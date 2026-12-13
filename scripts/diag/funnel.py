"""First-failing-stage attribution over the stage traces (diagnosis 13 Dec 2026).

    python scripts/diag/funnel.py <trace dir>

Reads runs/*.jsonl written by scripts/diag/trace-run.ts and outcomes-20261209.json
(scripts/diag/outcomes.ts), writes per-item attribution (attribution-*.jsonl) and
prints the tables funnel.md is built from (funnel-tables.md).
Method: Barnett et al. 2024 failure points, applied in pipeline order; the first
stage at which the gold passage (or, failing that, the gold file) is absent is
the failing stage. Generation vs guard split by the traced refusal path.
"""
import json
import sys
import os
import collections

D = sys.argv[1]
RUNS = os.path.join(D, 'runs')
OUT = json.load(open(os.path.join(D, 'outcomes-20261209.json'), encoding='utf8'))


def rows(name):
    import glob
    files = sorted(glob.glob(os.path.join(RUNS, name[:-6] + '*.jsonl')))
    files = [f for f in files if os.path.basename(f) == name or os.path.basename(f)[len(name) - 6] == '-' and len(os.path.basename(f)) == len(name) + 2]
    seen, out = set(), []
    for line in (l for f in files for l in open(f, encoding='utf8')):
        if line.strip():
            r = json.loads(line)
            if r['id'] not in seen:
                seen.add(r['id'])
                out.append(r)
    return out


def segments(events):
    """Events split by attempt (1 = k8 search, 2 = wider k16 search)."""
    seg, cur = {}, None
    for e in events:
        if e['stage'] == 'attempt':
            cur = e['n']
            seg[cur] = []
        elif cur is not None:
            seg[cur].append(e)
    return seg


def present(summary, level):
    if not isinstance(summary, dict):
        return False
    return summary.get('goldRank' if level == 'passage' else 'goldFileRank') is not None


def retrieval_stage(evs, level, gold_score):
    """The first retrieval stage, in pipeline order, where gold is absent; None if it reaches the final passages."""
    st = lambda name: [e for e in evs if e['stage'] == name]
    runs = st('latest.run')
    scope = st('retrieve.scope')
    pools = st('constrained.pool')
    uncand = st('unconstrained.candidates')
    in_pool = any(present(e['hits'], level) for e in pools) or any(present(e['hits'], level) for e in uncand)
    scope_paths = [e['paths'] for e in runs if e.get('paths')] or [e['paths'] for e in scope if e.get('paths')]
    scope_ok = (not scope_paths) or any(p.get('goldFileInScope') for p in scope_paths) or in_pool
    if not scope_ok:
        return 'S3 scope/filter excludes gold file'
    if not in_pool:
        floor = 0.78 if pools else 0.82
        if gold_score is not None and gold_score < floor:
            return 'S4a below score floor (%.2f)' % floor
        return 'S4b outside search pool (rank cut)'
    if pools:
        cands = st('constrained.candidates')
        if not any(present(e['hits'], level) for e in cands):
            # constrained, gold in pool but not a candidate, might still be rescued or in closest
            rescued = any(present(e.get('rescued'), level) for e in st('constrained.merged') + st('constrained.noRow'))
            closest = any(present(e['hits'], level) for e in st('constrained.closest'))
            if not (rescued or closest):
                return 'S5a matcher: no topic/use/value word (mightMatch)'
        passing = st('constrained.passing')
        filt = st('constrained.filtered')
        merged = st('constrained.merged')
        in_pass = any(present(e['hits'], level) for e in passing)
        in_filt = any(present(e['hits'], level) for e in filt)
        in_merged = any(present(e['hits'], level) or present(e.get('rescued'), level) for e in merged)
        in_norow = any(present(e.get('rescued'), level) for e in st('constrained.noRow')) or any(present(e['hits'], level) for e in st('constrained.closest'))
        if not (in_merged or in_norow):
            if not in_pass:
                if merged:
                    return 'S5b matcher: no row/section match, other rows matched (not rescued)'
                return 'S5c no row matched anywhere; not rescued / not in closest-8'
            if not in_filt:
                whys = [e['dropped'].get('goldWhy') for e in filt if isinstance(e.get('dropped'), dict) and e['dropped'].get('goldRank')]
                return 'S5d matcher filter dropped it (%s)' % (whys[0] if whys else '?')
            return 'S6 top-k cut after matching (limit 8/16/12)'
    else:
        if not any(present(e['hits'], level) for e in st('unconstrained.ordered')):
            return 'S6 top-k cut (unconstrained, 32 -> 8)'
    results = st('latest.runResult')
    found = st('retrieve.found')
    insc = st('retrieve.inScope')
    if results and any(present(e['hits'], level) for e in results) and not any(present(e['hits'], level) for e in found):
        return 'S7 version merge dropped it (searchLatestFirst slicing)'
    if found and not any(present(e['hits'], level) for e in insc):
        return 'S7 in-scope re-check dropped it'
    return None


def context_ok(evs, level):
    ctx = [e for e in evs if e['stage'] == 'answer.context']
    if not ctx:
        return None
    k = ctx[-1]['kept']
    rank = k.get('goldRank' if level == 'passage' else 'goldFileRank')
    return rank is not None and rank <= ctx[-1]['shown']


def path_of(evs):
    p = [e['path'] for e in evs if e['stage'] == 'answer.path']
    return p[-1] if p else None


GEN_REFUSE = {'draft-refused-not-allMatched', 'draft-refused-check-refused', 'draft-refused-check-empty'}
GUARD_REFUSE = {'check-refused-draft-unverified', 'check-no-figure-null', 'check-refused-draft-cites-rescued-null', 'check-no-figure-draft-cites-rescued-null', 'check-empty-draft-cites-rescued-null'}


def attribute(r, judged):
    """First failing stage for one traced item with model answers."""
    beh = r.get('behaviour') or 'answer'
    g = r['gold']
    level = 'passage' if g['method'] in ('quote', 'page') else 'file'
    gs = r.get('goldScores') or {}
    raw = r.get('rawDense') or {}
    gold_score = max([x for x in [gs.get('best'), raw.get('goldScore')] if x is not None], default=None)
    seg = segments(r['events'])
    rerun = r.get('rerunOutcome')
    if r.get('error'):
        return 'X harness/pipeline error', level
    if beh == 'abstain':
        p = path_of(sum(seg.values(), []))
        return 'G2 answered an unanswerable question (path %s)' % p, level
    if beh == 'clarify':
        p = path_of(sum(seg.values(), []))
        if judged == 'wrong':
            return 'G3 gave a single answer instead of the cases / a clarifying question (path %s)' % p, level
    if g['method'] == 'no-evidence':
        return 'N no gold evidence (cannot trace retrieval)', level
    if not g.get('goldFileIndexed') and raw.get('goldRank') is None:
        return 'S1 coverage: gold file has no chunk in the collection', level
    if g['method'] == 'none':
        pre = 'S2 ingest: gold text not found in the file chunks; '
    else:
        pre = ''
    # Retrieval: gold reached the final passages in either attempt?
    stages = {}
    reached = False
    for n, evs in seg.items():
        s = retrieval_stage(evs, level, gold_score)
        stages[n] = s
        if s is None:
            reached = True
    if not reached:
        s = stages.get(2) or stages.get(1)
        if s is None:
            s = stages.get(1)
        return pre + (s or 'S? retrieval (unattributed)'), level
    # Context
    ctx_reached = any(context_ok(evs, level) for evs in seg.values())
    ctx_any = any(context_ok(evs, level) is not None for evs in seg.values())
    if not ctx_any:
        # model never called on a retrieval with gold (first attempt empty?)
        return pre + 'S8 gold retrieved but no model call on those passages', level
    if not ctx_reached:
        return pre + 'S8 context cut (chars/token budget)', level
    # Generation / guards (from the rerun's traced path)
    last = seg[max(seg)]
    p = path_of(last)
    allp = [path_of(evs) for evs in seg.values()]
    agree = (judged == 'abstained') == (rerun == 'abstained')
    tag = '' if agree else ' [rerun disposition differs]'
    if judged == 'abstained':
        if r.get('notFound'):
            if all(x in GEN_REFUSE for x in allp if x):
                return pre + 'G1a model refused with gold in context (NOT_IN_DOCUMENTS)' + tag, level
            if any(x in GUARD_REFUSE for x in allp if x):
                return pre + 'H1 guard refused (check/verification) with gold in context' + tag, level
            return pre + 'G1? refused, path %s' % allp + tag, level
        if r.get('answer', '').strip() == '':
            return pre + 'I1 no provider answered' + tag, level
        return pre + 'G1b answered but judged abstained (hedged / figure removed / partial)' + tag, level
    if judged == 'wrong':
        dn = r.get('draftNumeric') or []
        fin = r.get('numeric')
        if dn and dn[-1] == 'correct' and fin not in ('correct', None):
            return pre + 'H2 guard broke a correct draft' + tag, level
        rm = [e for e in last if e['stage'] == 'answer.final' and e.get('removed')]
        if p == 'draft-clean-shown':
            return pre + 'G4a wrong answer, shown unchecked (draft clean)' + tag, level
        return pre + 'G4b wrong answer, survived the cross-check' + tag, level
    return pre + 'OK', level


def main():
    gold = rows('dev-gold-answers.jsonl')
    att_rows = []
    for r in gold:
        o = OUT.get(r['id'], {})
        judged = o.get('bOutcome')
        stage, level = attribute(r, judged)
        att_rows.append({'id': r['id'], 'judged': judged, 'aJudged': o.get('aOutcome'), 'rerun': r.get('rerunOutcome'), 'stage': stage, 'level': level,
                         'category': r.get('category'), 'difficulty': r.get('difficulty'), 'language': r.get('language'), 'state': r.get('state'),
                         'type': r.get('type'), 'behaviour': r.get('behaviour'), 'path': [path_of(evs) for evs in segments(r['events']).values()],
                         'goldMethod': r['gold']['method'], 'rawGoldRank': (r.get('rawDense') or {}).get('goldRank'),
                         'goldBest': (r.get('goldScores') or {}).get('best'), 'firstGoldRank': (r.get('first') or {}).get('goldRank'),
                         'provider': r.get('provider')})
    traced = {a['id'] for a in att_rows}
    for r in rows('dev-gold-retrieval-approx-rest.jsonl'):
        if r['id'] in traced:
            continue
        o = OUT.get(r['id'], {})
        ra = retrieval_only(r)
        st = ra['stage']
        beh = r.get('behaviour') or 'answer'
        if beh == 'abstain':
            st = 'G2 answered an unanswerable question (path not traced: brain outage)'
        elif st.startswith('R ') or ' / R ' in st:
            st = st.replace('R reached final passages', 'R? gold retrieved') + ' -- generation not traced (brain outage)'
        att_rows.append({'id': r['id'], 'judged': o.get('bOutcome'), 'aJudged': o.get('aOutcome'), 'rerun': None, 'stage': st, 'level': ra['level'],
                         'category': r.get('category'), 'difficulty': r.get('difficulty'), 'language': r.get('language'), 'state': r.get('state'),
                         'type': r.get('type'), 'behaviour': r.get('behaviour'), 'path': None, 'goldMethod': r['gold']['method'],
                         'rawGoldRank': (r.get('rawDense') or {}).get('goldRank'), 'goldBest': (r.get('goldScores') or {}).get('best'),
                         'firstGoldRank': (r.get('first') or {}).get('goldRank'), 'provider': None, 'tracedAnswers': False})
    with open(os.path.join(D, 'attribution-dev-gold.jsonl'), 'w', encoding='utf8') as f:
        for a in att_rows:
            f.write(json.dumps(a, ensure_ascii=False) + '\n')
    md = []
    md += tables(att_rows, 'dev_trijya_bylaws_e5, 299 sample, with answers (judged 9 Dec outcome B)')
    md += scores_and_crowding(gold, 'dev 299 sample')
    md += extras(gold)
    # Retrieval-only runs
    for name, label in [('dev-variants-retrieval.jsonl', 'dev_trijya_bylaws_e5, 358 variants, retrieval only'),
                        ('struct-all-retrieval.jsonl', 'bylaws__e5__struct__20261208, all 657, retrieval only'),
                        ('dev-gold-retrieval-exact.jsonl', 'dev_trijya_bylaws_e5, 299 sample, retrieval only, EXACT kNN counterfactual (DIAG_QDRANT_EXACT=1)')]:
        rs = rows(name)
        if not rs:
            continue
        ra = [retrieval_only(r) for r in rs]
        with open(os.path.join(D, 'attribution-' + name), 'w', encoding='utf8') as f:
            for a in ra:
                f.write(json.dumps(a, ensure_ascii=False) + '\n')
        md += retrieval_tables(ra, label)
        md += scores_and_crowding(rs, label)
    if gold:
        md += retrieval_tables([retrieval_only(r) for r in gold], 'dev_trijya_bylaws_e5, 299 sample, retrieval stages only (same traces)')
    ex = {r['id']: retrieval_only(r) for r in rows('dev-gold-retrieval-exact.jsonl')}
    if gold and ex:
        ap = {r['id']: retrieval_only(r) for r in gold}
        def first(r):
            g = r['gold']
            lvl = 'passage' if g['method'] in ('quote', 'page') else 'file'
            gs = r.get('goldScores') or {}
            raw = r.get('rawDense') or {}
            sc = max([x for x in [gs.get('best'), raw.get('goldScore')] if x is not None], default=None)
            return retrieval_stage(segments(r['events']).get(1, []), lvl, sc) is None
        fa = {r['id']: first(r) for r in gold if r['gold']['method'] != 'no-evidence'}
        fe = {r['id']: first(r) for r in rows('dev-gold-retrieval-exact.jsonl') if r['gold']['method'] != 'no-evidence'}
        pair = collections.Counter((fa[i], fe[i]) for i in fa if i in fe)
        md += ['## HNSW (approximate) vs exact kNN, dev 299, gold reaches the final passages of the FIRST (k=8) search', '',
               'approx yes / exact yes %d; approx no / exact yes %d; approx yes / exact no %d; both no %d.' % (pair[(True, True)], pair[(False, True)], pair[(True, False)], pair[(False, False)]), '']
        rk = [(ap[i].get('rawGoldRank'), ex[i].get('rawGoldRank')) for i in ap if i in ex and ap[i]['level'] == 'passage']
        md += ['Raw top-100 gold presence: approx %d, exact %d of %d located.' % (sum(1 for a, _ in rk if a), sum(1 for _, b in rk if b), len(rk)), '']
    open(os.path.join(D, 'funnel-tables.md'), 'w', encoding='utf8').write('\n'.join(md) + '\n')
    print(len(att_rows))


def retrieval_only(r):
    o = OUT.get(r['id'], {})
    g = r['gold']
    level = 'passage' if g['method'] in ('quote', 'page') else 'file'
    gs = r.get('goldScores') or {}
    raw = r.get('rawDense') or {}
    gold_score = max([x for x in [gs.get('best'), raw.get('goldScore')] if x is not None], default=None)
    seg = segments(r['events'])
    if r.get('error'):
        st = 'X error'
    elif g['method'] == 'no-evidence':
        st = 'N no gold evidence'
    elif not g.get('goldFileIndexed') and raw.get('goldRank') is None:
        st = 'S1 coverage: gold file has no chunk in the collection'
    else:
        s1 = retrieval_stage(seg.get(1, []), level, gold_score)
        s2 = retrieval_stage(seg.get(2, []), level, gold_score) if 2 in seg else s1
        st = 'R reached final passages (k=8)' if s1 is None else ('R reached final passages (wider k=16 only)' if s2 is None else s1)
        if g['method'] == 'none':
            st = 'S2 ingest (gold text not in file chunks) / ' + st
    return {'id': r['id'], 'collection': r.get('collection'), 'stage': st, 'level': level, 'judged': o.get('bOutcome'),
            'category': r.get('category'), 'difficulty': r.get('difficulty'), 'language': r.get('language'), 'state': r.get('state'),
            'type': r.get('type'), 'behaviour': r.get('behaviour'), 'rawGoldRank': raw.get('goldRank'), 'goldBest': gold_score,
            'firstGoldRank': (r.get('first') or {}).get('goldRank'), 'variant': r.get('variant'), 'variantOf': r.get('variantOf')}


def table(counter_rows, head):
    out = ['| ' + ' | '.join(head) + ' |', '|' + '---|' * len(head)]
    out += ['| ' + ' | '.join(str(x) for x in row) + ' |' for row in counter_rows]
    return out


def slice_table(rs, key, stages):
    vals = sorted(set(str(r.get(key)) for r in rs))
    head = [key, 'n'] + [s.split(' ')[0] for s in stages]
    body = []
    for v in vals:
        sub = [r for r in rs if str(r.get(key)) == v]
        c = collections.Counter(short(r['stage']) for r in sub)
        body.append([v, len(sub)] + [c.get(s, 0) for s in stages])
    return table(body, head)


def short(stage):
    s = stage.split(' [')[0]
    if s.startswith('S2 ingest: gold text not found in the file chunks; '):
        return 'S2'
    return s.split(' ')[0]


def tables(att, label):
    md = ['## ' + label, '']
    for outcome in ['wrong', 'abstained']:
        rs = [a for a in att if a['judged'] == outcome]
        md += ['### Judged %s: %d items, by first failing stage' % (outcome, len(rs)), '']
        c = collections.Counter(a['stage'].split(' [')[0] for a in rs)
        md += table([[k, v, '%.0f%%' % (100 * v / len(rs))] for k, v in c.most_common()], ['first failing stage', 'n', 'share'])
        unstable = sum(1 for a in rs if 'rerun disposition differs' in a['stage'])
        md += ['', 'Rerun disposition differs from the judged one (generation-stage label less certain): %d' % unstable, '']
        stages = [k for k, _ in collections.Counter(short(a['stage']) for a in rs).most_common()]
        for key in ['category', 'difficulty', 'language', 'type', 'behaviour']:
            md += ['#### %s by %s' % (outcome, key), ''] + slice_table(rs, key, stages) + ['']
        md += ['#### %s by state (states with 3+ items)' % outcome, '']
        big = {s for s, n in collections.Counter(str(a['state']) for a in rs).items() if n >= 3}
        md += slice_table([a for a in rs if str(a['state']) in big], 'state', stages) + ['']
    return md


def retrieval_tables(ra, label):
    md = ['## Retrieval funnel: ' + label, '']
    c = collections.Counter(r['stage'] for r in ra)
    md += table([[k, v, '%.0f%%' % (100 * v / len(ra))] for k, v in c.most_common()], ['furthest / failing stage', 'n', 'share']) + ['']
    for outcome in ['wrong', 'abstained', 'correct']:
        rs = [r for r in ra if r['judged'] == outcome]
        if not rs:
            continue
        cc = collections.Counter(r['stage'] for r in rs)
        md += ['Judged %s (9 Dec, B): %d -> ' % (outcome, len(rs)) + '; '.join('%s: %d' % (k, v) for k, v in cc.most_common()), '']
    for key in ['language', 'category']:
        stages = [k for k, _ in collections.Counter(short(r['stage']) for r in ra).most_common()]
        md += ['#### by %s' % key, ''] + slice_table(ra, key, stages) + ['']
    return md


def hist(vals, edges):
    out = []
    for lo, hi in zip(edges, edges[1:]):
        out.append(sum(1 for v in vals if lo <= v < hi))
    return out


def scores_and_crowding(rs, label):
    md = ['## Gold passage scores and top-8 crowding: ' + label, '']
    best = []
    for r in rs:
        gs = r.get('goldScores') or {}
        raw = r.get('rawDense') or {}
        v = max([x for x in [gs.get('best'), raw.get('goldScore')] if x is not None], default=None)
        if v is not None:
            best.append(v)
    edges = [0, 0.76, 0.78, 0.80, 0.81, 0.82, 0.83, 0.84, 0.86, 0.88, 1.01]
    h = hist(best, edges)
    md += ['Best dense score of the gold passage (or its copy), %d items with a located gold passage:' % len(best), '']
    md += table([['%.2f-%.2f' % (lo, hi), n] for (lo, hi), n in zip(zip(edges, edges[1:]), h)], ['score', 'items'])
    if best:
        below = sum(1 for v in best if v < 0.82)
        below78 = sum(1 for v in best if v < 0.78)
        md += ['', 'Below 0.82 (RAG_MIN_SCORE): %d of %d (%.0f%%); below 0.78 (constrained floor): %d (%.0f%%).' % (below, len(best), 100 * below / len(best), below78, 100 * below78 / len(best)), '']
    top1 = [r['rawDense']['top1Score'] for r in rs if r.get('rawDense') and r['rawDense'].get('top1Score') is not None]
    if top1:
        top1.sort()
        md += ['Top-1 raw score: median %.3f, 10th pct %.3f; items whose top-1 is below 0.82: %d of %d.' % (top1[len(top1) // 2], top1[len(top1) // 10], sum(1 for v in top1 if v < 0.82), len(top1)), '']
    ranks = [r['rawDense'].get('goldRank') for r in rs if r.get('rawDense') and r['gold']['method'] in ('quote', 'page')]
    if ranks:
        n = len(ranks)
        f = lambda k: sum(1 for x in ranks if x is not None and x <= k)
        md += ['Gold passage rank in the raw dense top-100 (no scope, no threshold): @1 %d, @8 %d, @20 %d, @100 %d, of %d located (%.0f%% / %.0f%% / %.0f%% / %.0f%%).' % (f(1), f(8), f(20), f(100), n, 100 * f(1) / n, 100 * f(8) / n, 100 * f(20) / n, 100 * f(100) / n), '']
    cr = [r['rawDense'] for r in rs if r.get('rawDense')]
    if cr:
        crowd = [x['top8Copies'] for x in cr]
        md += ['Raw top-8 crowding by duplicate copies (dedupePassages on the unscoped top-8, i.e. what a search without RC9 dedupe sees): items with >=1 copy %d of %d (%.0f%%); >=3 copies %d (%.0f%%); mean copies %.2f; mean BIS-model passages in top-8 %.2f.' % (
            sum(1 for c in crowd if c >= 1), len(crowd), 100 * sum(1 for c in crowd if c >= 1) / len(crowd), sum(1 for c in crowd if c >= 3), 100 * sum(1 for c in crowd if c >= 3) / len(crowd), sum(crowd) / len(crowd), sum(x['top8Model'] for x in cr) / len(cr)), '']
    return md



def extras(rs):
    md = ['## Other measured signals (dev 299, with answers)', '']
    # Query understanding (chat path) vs the eval's scope
    kinds = collections.Counter()
    mism = []
    for r in rs:
        u = r.get('understanding') or {}
        p = u.get('chatPlan') or {}
        k = p.get('kind') or ('error' if p.get('error') else '?')
        if k == 'reply':
            k = 'reply:' + str(p.get('reason'))
        kinds[k] += 1
        if p.get('kind') == 'search':
            st = r.get('state')
            one = st if st and '/' not in st else None
            if (p.get('state') or None) != one:
                mism.append((r['id'], one, p.get('state')))
    md += ['Chat query understanding (planDocumentQuery, no history) on the 299 questions: ' + '; '.join('%s %d' % kv for kv in kinds.most_common()) + '.', '']
    md += ['Of the searched ones, the chat would scope to a different state than the eval (case.state): %d. Examples: %s' % (len(mism), '; '.join('%s eval=%s chat=%s' % m for m in mism[:6])), '']
    hist_ = collections.Counter((r.get('understanding') or {}).get('history') for r in rs)
    md += ['asksForHistory true: %d of %d.' % (hist_.get(True, 0), len(rs)), '']
    vm = collections.Counter()
    for r in rs:
        seg = segments(r['events'])
        f = [e for e in seg.get(1, []) if e['stage'] == 'retrieve.found']
        if f:
            vm[(f[0].get('versionMode'), OUT.get(r['id'], {}).get('bOutcome'))] += 1
    md += ['Version mode of the first search, by judged outcome: ' + '; '.join('%s/%s %d' % (k[0], k[1], v) for k, v in sorted(vm.items(), key=lambda x: -x[1])), '']
    # Constrained vs not
    cons = collections.Counter()
    for r in rs:
        seg = segments(r['events'])
        u = r.get('understanding') or {}
        cons[(bool(u.get('topics') or u.get('uses') or u.get('area') is not None or u.get('height') is not None or u.get('road') is not None), OUT.get(r['id'], {}).get('bOutcome'))] += 1
    md += ['Constrained (pattern) path vs unconstrained, by judged outcome: ' + '; '.join('%s/%s %d' % ('constrained' if k[0] else 'unconstrained', k[1], v) for k, v in sorted(cons.items(), key=lambda x: -x[1])), '']
    # Rescue (reranker) health
    rc = [e for r in rs for e in r['events'] if e['stage'] == 'rescue' and e.get('enabled')]
    att = [e for e in rc if e.get('attempted')]
    md += ['Rescue reranker calls: %d; attempted %d; failed %d (%s); skipped for budget/pause %d; rescued >=1 passage %d.' % (
        len(rc), len(att), sum(1 for e in att if e.get('failure')), '; '.join('%s x%d' % kv for kv in collections.Counter((e.get('failure') or '')[:70] for e in att if e.get('failure')).most_common(2)),
        sum(1 for e in rc if not e.get('attempted') and e.get('unknown')), sum(1 for e in rc if e.get('picked'))), '']
    # Model and prompt
    prov = collections.Counter(r.get('provider') for r in rs)
    md += ['Provider of the shown answer (rerun): ' + '; '.join('%s %d' % kv for kv in prov.most_common()) + '.', '']
    toks = sorted(e['promptTokens'] for r in rs for e in r['events'] if e['stage'] == 'answer.context')
    cut = sum(1 for r in rs for e in r['events'] if e['stage'] == 'answer.context' and isinstance(e.get('kept'), dict) and isinstance(e.get('passagesIn'), dict) and e['kept']['n'] < e['passagesIn']['n'])
    shown_cut = sum(1 for r in rs for e in r['events'] if e['stage'] == 'answer.context' and isinstance(e.get('kept'), dict) and e['shown'] < e['kept']['n'])
    if toks:
        md += ['Answer prompts: %d; estimated tokens median %d, 90th pct %d, max %d; passages dropped by the token fit in %d prompts, by the 12,000-char cut in %d.' % (len(toks), toks[len(toks) // 2], toks[int(len(toks) * 0.9)], toks[-1], cut, shown_cut), '']
    drafts = [e for r in rs for e in r['events'] if e['stage'] == 'answer.draft']
    md += ['Drafts: %d; empty (no provider) %d; NOT_IN_DOCUMENTS %d.' % (len(drafts), sum(1 for e in drafts if not e.get('text')), sum(1 for e in drafts if str(e.get('text', '')).startswith('NOT_IN_DOCUMENTS'))), '']
    dprov = collections.Counter(((e.get('meta') or {}).get('provider') if e.get('text') else 'none') for r in rs for e in r['events'] if e['stage'] == 'answer.draft')
    cprov = collections.Counter(((e.get('meta') or {}).get('provider') if e.get('result') == 'text' else e.get('result')) for r in rs for e in r['events'] if e['stage'] == 'answer.checkResult')
    md += ['Draft written by: ' + '; '.join('%s %d' % kv for kv in dprov.most_common()) + '. Check result/provider: ' + '; '.join('%s %d' % kv for kv in cprov.most_common()) + '. (A non-brain draft means the brain refused or failed: the logs show "prompt too long for the brain context (9906 + 2500 > 12288)" although fitRetrieval estimated it fits, then Groq "Invalid API Key".)', '']
    reasons = collections.Counter(x for r in rs for e in r['events'] if e['stage'] == 'answer.review' and e.get('reasons') for x in e['reasons'])
    md += ['Reasons a draft went to the check: ' + '; '.join('%s %d' % kv for kv in reasons.most_common()) + '.', '']
    paths = collections.Counter()
    for r in rs:
        for evs in segments(r['events']).values():
            p = path_of(evs)
            if p:
                paths[(p, OUT.get(r['id'], {}).get('bOutcome'))] += 1
    md += ['Answer paths (each model call sequence) by judged outcome:', '']
    md += table([[k[0], k[1], v] for k, v in sorted(paths.items(), key=lambda x: -x[1])], ['path', 'judged', 'n']) + ['']
    rem = sum(1 for r in rs for e in r['events'] if e['stage'] == 'answer.final' and e.get('removed'))
    md += ['Shown answers with at least one figure replaced by "Figure not found" (verifyAnswerNumbers): %d.' % rem, '']
    agree = collections.Counter((OUT.get(r['id'], {}).get('bOutcome'), r.get('rerunOutcome')) for r in rs)
    md += ['Judged 9 Dec outcome vs this rerun (code-scored; text items "unscored"): ' + '; '.join('%s->%s %d' % (k[0], k[1], v) for k, v in sorted(agree.items(), key=lambda x: -x[1])), '']
    return md


if __name__ == '__main__':
    main()
