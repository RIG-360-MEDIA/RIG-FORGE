"""Three item examples per first-failing stage, with the trace evidence (diagnosis 13 Dec 2026)."""
import json, sys, os, collections
D = sys.argv[1]
TS = 'D:/dev/_output/rig-forge/2026-12-09/testset'
items = {}
for f in ['gold.jsonl', 'variants.jsonl']:
    for l in open(f'{TS}/accepted/{f}', encoding='utf8'):
        if l.strip():
            x = json.loads(l); items[x['id']] = x
att = [json.loads(l) for l in open(os.path.join(D, 'attribution-dev-gold.jsonl'), encoding='utf8')]
tr = {}
for fn in ['dev-gold-answers.jsonl', 'dev-gold-retrieval-approx-rest.jsonl']:
    fp = os.path.join(D, 'runs', fn)
    if os.path.exists(fp):
        for l in open(fp, encoding='utf8'):
            r = json.loads(l); tr.setdefault(r['id'], r)
by = collections.defaultdict(list)
for a in att:
    if a['judged'] in ('wrong', 'abstained') and 'rerun disposition differs' not in a['stage'] and a['id'] in tr:
        by[a['stage']].append(a)
out = []
for stage, lst in sorted(by.items(), key=lambda kv: -len(kv[1])):
    out.append(f'## {stage} ({len(lst)})\n')
    for a in lst[:3]:
        r = tr[a['id']]; it = items[a['id']]
        ev = (it.get('evidence') or [{}])[0]
        raw = r.get('rawDense') or {}
        first = r.get('first') or {}
        stages = [e for e in r['events'] if e['stage'] in ('constrained.pool', 'constrained.candidates', 'constrained.passing', 'constrained.filtered', 'constrained.merged', 'unconstrained.candidates', 'unconstrained.ordered', 'retrieve.found', 'answer.context')]
        def g(e):
            h = e.get('hits') or e.get('kept') or {}
            return f"{e['stage']}: n={h.get('n')} gold@{h.get('goldRank')} file@{h.get('goldFileRank')}"
        drafts = [e.get('text', '')[:300].replace('\n', ' ') for e in r['events'] if e['stage'] == 'answer.draft']
        paths = [e['path'] for e in r['events'] if e['stage'] == 'answer.path']
        out.append(f"- **{a['id']}** ({a['category']}, {a['language']}, state {a['state']}; judged {a['judged']}, rerun {a['rerun']})")
        out.append(f"  - Q: {it['question'][:220]}")
        out.append(f"  - Expected: {str((it.get('expected') or {}).get('value'))[:160]} | evidence {ev.get('file')} p{ev.get('page')}: \"{str(ev.get('quote'))[:160]}\"")
        out.append(f"  - Gold located by {r['gold']['method']}; gold best score {(r.get('goldScores') or {}).get('best')} (rank in collection {(r.get('goldScores') or {}).get('rankInCollection')}); raw top-100 gold@{raw.get('goldRank')}, file@{raw.get('goldFileRank')}; raw top-1 {raw.get('top1Score')}")
        out.append(f"  - Scope used {r.get('scopeUsed')}; first search: n={first.get('n')} gold@{first.get('goldRank')} file@{first.get('goldFileRank')} allMatched={first.get('allMatched')} requirement={first.get('requirement')}")
        out.append('  - Stages: ' + ' | '.join(g(e) for e in stages[:9]))
        if drafts:
            out.append(f"  - Paths {paths}; draft: {drafts[-1][:300]}")
        if r.get('answer'):
            out.append(f"  - Shown answer (rerun): {r['answer'][:300].replace(chr(10), ' ')}")
        out.append('')
open(os.path.join(D, 'examples.md'), 'w', encoding='utf8').write('# Examples per first failing stage (dev 299, with answers)\n\n' + '\n'.join(out) + '\n')
print(len(by))
