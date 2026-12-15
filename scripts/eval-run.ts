/**
 * Gold-set runner (gaps G1, G5; plan S1.2.1). Scores the CURRENT pipeline on
 * eval/data/*.jsonl and writes eval/reports/<stamp>.json and .md, per slice
 * (type, language, state, split) with 95% Wilson intervals.
 *
 *   npx tsx scripts/eval-run.ts [--env .env.local] [--org trijya] [--answers] [--split dev|heldout|all]
 *
 * Default: retrieval only (no model calls): recall@1/5/10 and MRR against
 * the gold source file. --answers also runs the answer path (provider calls
 * per the env file) and scores numeric items, abstain and clarify items.
 * Run against the sandbox and dev collections; never tune on 'heldout'.
 *
 * Acceptance items (eval/data/acceptance-latest.jsonl: an older_source is
 * given) are also scored on the client's four checks for "answers from the
 * latest document" (lib/eval/acceptance.ts; brief 30 Nov 2026, section 4):
 * latest document answers (retrieval: first passage; answers: first cited
 * document + figure), zero figures outside the cited passages, document name
 * and date stated, older version only when asked or marked Superseded.
 * Template slots still holding "<fill: ...>" are skipped and counted.
 *
 * --resolved <resolved/<collection>.jsonl> (plan ST0.04.03; off by default, the
 * run is then unchanged): passage-level retrieval on gold resolved by
 * scripts/eval/resolve_gold.py for the collection this run reads. Each row gets
 * `stage_candidates` (passage keys per stage: `retrieved`, `final-context`;
 * the raw-dense / fused / post-rerank stages join when the trace hooks land)
 * and `retrieval_metrics` (R@k, all-evidence R@k, nDCG@10, MRR@100, M-RET-04,
 * 05, 07, M-CTX-01); the report adds a per-stage table. --k sets the retrieval
 * depth (default 8, as before); recall at k above the depth is not reported.
 */
import fs from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const envFile = opt('env', '.env.local')
const org = opt('org', 'trijya')
const splitWanted = opt('split', 'dev')
const withAnswers = argv.includes('--answers')
/** Items answered at once (the brain serves 2 Forge calls at a time). */
const concurrency = Math.max(1, Number(opt('concurrency', '1')))
/** Only these ids (comma-separated), or the first N items. */
// --only-file: ids in a file (commas or new lines); a long --only list is over the Windows command-line limit.
const onlyText = opt('only-file', '') ? fs.readFileSync(opt('only-file', ''), 'utf8') : opt('only', '')
const onlyIds = onlyText ? new Set(onlyText.split(/[,\r\n]+/).map((s) => s.trim()).filter(Boolean)) : null
const limitItems = Number(opt('limit', '0'))
/** A rows file of an interrupted run: its items are not run again. */
const resumeFile = opt('resume', '')
/** Resolved gold for passage-level metrics (off by default). */
const resolvedFile = opt('resolved', '')
const depth = Math.max(1, Number(opt('k', '8')))

for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}

interface Item {
  id: string
  type: string
  question: string
  language: string
  case?: { state?: string; area?: 'central' | 'all-states' }
  expected?: { value?: string; unit?: string }
  expected_behaviour?: string
  source?: { file: string; page: number; same_content?: string[] }
  older_source?: { file: string; value?: string; same_content?: string[] }
  asks_history?: boolean
  split?: string
  category?: string
  difficulty?: { level?: number; features?: string[] }
}

let templateSlots = 0

function loadItems(): Item[] {
  const dir = opt('data', path.join('eval', 'data'))
  const items: Item[] = []
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl') && x !== 'TEMPLATE.jsonl')) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue
      // A template slot an architect has not filled yet.
      if (line.includes('<fill') || line.includes('"<architect>"')) { templateSlots++; continue }
      items.push(JSON.parse(line) as Item)
    }
  }
  const chosen = items
    .filter((i) => splitWanted === 'all' || (i.split ?? 'dev') === splitWanted)
    .filter((i) => !onlyIds || onlyIds.has(i.id))
  return limitItems > 0 ? chosen.slice(0, limitItems) : chosen
}

/**
 * CRAG-style outcome (research brief 9 Dec 2026): a wrong answer costs more
 * than none. correct +1, abstained / not answered 0, wrong -1. Items to abstain
 * on or to clarify are correct when the answer does so, wrong when it states
 * an answer instead.
 */
function outcomeOf(item: Item, row: Record<string, unknown>, text: string, sc: typeof import('../lib/eval/scorers')): 'correct' | 'abstained' | 'wrong' | 'unscored' {
  const behaviour = item.expected_behaviour ?? (item.type === 'abstain' ? 'abstain' : item.type === 'clarify' ? 'clarify' : 'answer')
  const abstained = sc.isAbstention(text) || !text.trim()
  if (behaviour === 'abstain') return abstained ? 'correct' : 'wrong'
  if (behaviour === 'clarify') return sc.isClarification(text) ? 'correct' : abstained ? 'abstained' : 'wrong'
  if (abstained) return 'abstained'
  if (row.numeric) return row.numeric === 'correct' ? 'correct' : row.numeric === 'missing' ? 'unscored' : 'wrong'
  return 'unscored' // text answers: the judge step decides
}

async function main() {
  const items = loadItems()
  if (!items.length) {
    console.log(`eval-run: no gold items yet (eval/data/*.jsonl besides TEMPLATE; ${templateSlots} template slots not filled). Architects write them per eval/guideline.md.`)
    return
  }
  const ans = await import('../lib/rag/answer')
  const sc = await import('../lib/eval/scorers')
  const acc = await import('../lib/eval/acceptance')
  const rm = await import('../lib/eval/retrieval-metrics')
  const rg = await import('../lib/eval/resolved-gold')
  const resolved = resolvedFile ? rg.readResolved(resolvedFile) : null
  const { runWithOrg } = await import('../lib/tenant-context')

  // Same-content copies (one PDF under two names) count as the document
  // itself: the item's own list plus the registry's duplicate links.
  const registry = items.some((i) => i.older_source) ? await registryCopies(org, runWithOrg) : []
  const copiesOf = (file: string, listed: string[] = []) => [...new Set([...listed, ...acc.sameContentCopies(registry, file)])].filter((f) => f.toLowerCase() !== file.toLowerCase()).sort()

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const outDir = path.join('eval', 'reports')
  fs.mkdirSync(outDir, { recursive: true })
  // Every finished item is appended here at once, so a long run that is
  // stopped loses nothing (--resume <this file>).
  const rowsFile = resumeFile || path.join(outDir, `${stamp}.rows.jsonl`)
  const done = new Map<string, Record<string, unknown>>()
  if (resumeFile && fs.existsSync(resumeFile)) {
    for (const line of fs.readFileSync(resumeFile, 'utf8').split(/\r?\n/)) if (line.trim()) { const r = JSON.parse(line); done.set(r.id, r) }
    console.log(`eval-run: resuming, ${done.size} items already done`)
  }

  const rows: Array<Record<string, unknown>> = [...done.values()]
  const todo = items.filter((i) => !done.has(i.id))
  let next = 0
  let finished = 0
  const runOne = async (item: Item) => {
    const row: Record<string, unknown> = { id: item.id, type: item.type, language: item.language, state: item.case?.state ?? null, split: item.split ?? 'dev',
      category: item.category ?? null, difficulty: item.difficulty?.level ?? null, behaviour: item.expected_behaviour ?? null }
    const t0 = Date.now()
    try {
      // A comparison across states ("Bihar / Jharkhand") searches every state's bylaws.
      const oneState = item.case?.state && !item.case.state.includes('/') ? item.case.state : null
      const scope = oneState ? { state: oneState } : { area: item.case?.area ?? 'all-states' as const }
      const r = await runWithOrg(org, () => ans.retrieve('bylaws', item.question, depth, scope))
      if (item.source?.file) row.rank = sc.firstHitRank(r.passages.map((p) => p.fileName), item.source.file)
      const units = resolved?.get(item.id)
      if (units) {
        const cand = (ps: typeof r.passages) => ps.map((p) => rg.candidateOf({ ...p, page: (p as { page?: number | null }).page ?? null }))
        const stages = { retrieved: cand(r.passages), 'final-context': cand(r.passages.slice(0, ans.passagesInContext(r.passages))) }
        row.stage_candidates = Object.fromEntries(Object.entries(stages).map(([k, v]) => [k, v.map((c) => c.id)]))
        const goldFiles = [...new Set(units.map((u) => u.file).filter((f): f is string => !!f))]
        row.retrieval_metrics = rm.stageMetrics(units, goldFiles, stages)
        row.gold_units = units.length
        row.gold_units_text_absent = units.filter((u) => u.class === 'text-absent').length
      }
      const accItem = item.older_source && item.source?.file
        ? {
            question: item.question, latestFile: item.source.file, expectedValue: item.expected?.value, unit: (item.expected?.unit ?? 'none') as never,
            olderFile: item.older_source.file, asksHistory: item.asks_history === true,
            latestCopies: copiesOf(item.source.file, item.source.same_content), olderCopies: copiesOf(item.older_source.file, item.older_source.same_content),
          }
        : null
      if (accItem) {
        row.acceptance = true
        row.latestCopies = accItem.latestCopies
        row.firstPassage = r.passages[0]?.fileName ?? null
        const shown = r.passages.slice(0, ans.passagesInContext(r.passages))
        row.accFirstPassageLatest = acc.firstPassageIsLatest(shown, accItem)
        row.accOlderPassagesMarked = acc.olderPassagesMarked(shown, accItem)
      }
      if (withAnswers) {
        let text = ''
        const out = await runWithOrg(org, () => ans.answerNeverNotFound({
          first: r, second: ans.widerRetrieval(r), question: item.question, history: [], orgName: 'Forge', emit: (d) => { text += d },
        }))
        text = out.text || text
        // Which model wrote the shown answer (brain, or a cloud fallback).
        row.provider = out.meta?.provider ?? null
        // Kept in the report (not the .md) so a failing check can be read against the answer and its passages.
        row.answer = text
        row.answerFrom = out.retrieval?.passages.slice(0, ans.passagesInContext(out.retrieval.passages)).map((p) => p.fileName) ?? []
        if (item.type === 'numeric' && item.expected?.value) {
          row.numeric = sc.scoreNumeric(text, { value: item.expected.value, unit: (item.expected.unit ?? 'none') as never, numbers: (item.expected as { numbers?: Array<number | number[]> }).numbers }).verdict
        }
        if (item.expected_behaviour === 'abstain') row.abstainedCorrectly = sc.isAbstention(text)
        if (item.expected_behaviour === 'clarify') row.clarified = sc.isClarification(text)
        if (item.type === 'numeric' || item.type === 'text') row.overAbstained = sc.isAbstention(text)
        row.cited = ans.answerReferences(text, out.retrieval?.passages ?? [], 'bylaws').length
        row.outcome = outcomeOf(item, row, text, sc)
        // No figure in an answer that is not in a passage it cites (all items).
        if (out.retrieval) {
          const shownAll = out.retrieval.passages.slice(0, ans.passagesInContext(out.retrieval.passages))
          row.figuresNotInCited = acc.figuresNotInCitedPassages(text, shownAll, item.question)
        }
        if (accItem && out.retrieval) {
          const shown = out.retrieval.passages.slice(0, ans.passagesInContext(out.retrieval.passages))
          row.accAnsweredFromLatest = acc.answeredFromLatest(text, shown, accItem)
          row.accFiguresNotInCited = acc.figuresNotInCitedPassages(text, shown, item.question)
          row.accDocumentAndDate = acc.statesDocumentAndDate(text, shown)
          row.accOlderOnlyIfAskedOrMarked = acc.olderShownOnlyIfAskedOrMarked(text, shown, accItem)
        } else if (accItem) {
          row.accAnsweredFromLatest = false // not found: the latest document did not answer
        }
      }
    } catch (e) {
      row.error = e instanceof Error ? e.message.slice(0, 200) : 'failed'
    }
    row.ms = Date.now() - t0
    rows.push(row)
    fs.appendFileSync(rowsFile, JSON.stringify(row) + '\n')
    finished++
    if (finished % 10 === 0 || finished === todo.length) console.log(`eval-run: ${finished}/${todo.length} done`)
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
    while (next < todo.length) await runOne(todo[next++]!)
  }))

  // Slices: overall, by type, language, state.
  const slices = new Map<string, Array<Record<string, unknown>>>()
  const add = (k: string, r: Record<string, unknown>) => { if (!slices.has(k)) slices.set(k, []); slices.get(k)!.push(r) }
  for (const r of rows) {
    add('all', r)
    add(`type:${r.type}`, r)
    add(`language:${r.language}`, r)
    if (r.state) add(`state:${r.state}`, r)
    if (r.category) add(`category:${r.category}`, r)
    if (r.difficulty) add(`difficulty:${r.difficulty}`, r)
  }
  const report = [...slices].map(([name, rs]) => {
    const ranked = rs.filter((r) => 'rank' in r).map((r) => r.rank as number | null)
    const numeric = rs.filter((r) => r.numeric)
    const fatal = numeric.filter((r) => String(r.numeric).startsWith('fatal')).length
    const abst = rs.filter((r) => 'abstainedCorrectly' in r)
    const over = rs.filter((r) => 'overAbstained' in r)
    return {
      slice: name, n: rs.length, errors: rs.filter((r) => r.error).length,
      recallAt10: ranked.length ? sc.wilson(ranked.filter((x) => x !== null && x <= 10).length, ranked.length) : null,
      recallAt1: ranked.length ? sc.recallAtK(ranked, 1) : null,
      mrr: ranked.length ? sc.meanReciprocalRank(ranked) : null,
      numericCorrect: numeric.length ? sc.wilson(numeric.filter((r) => r.numeric === 'correct').length, numeric.length) : null,
      numericFatal: numeric.length ? fatal : null,
      abstention: abst.length ? sc.wilson(abst.filter((r) => r.abstainedCorrectly).length, abst.length) : null,
      overAbstention: over.length ? sc.wilson(over.filter((r) => r.overAbstained).length, over.length) : null,
      gated: rs.length >= 75,
      ...crag(rs),
    }
  })

  // The client's acceptance table (brief section 4): targets 100%, zero, every, every.
  const accRows = rows.filter((r) => r.acceptance)
  const share = (key: string) => {
    const rs = accRows.filter((r) => key in r)
    return rs.length ? `${rs.filter((r) => r[key] === true).length}/${rs.length}` : '-'
  }
  const extraFigures = accRows.reduce((n, r) => n + (Array.isArray(r.accFiguresNotInCited) ? (r.accFiguresNotInCited as unknown[]).length : 0), 0)
  const acceptance = accRows.length ? [
    '', `## Acceptance: answers from the latest document (${accRows.length} items; ${templateSlots} template slots not filled)`, '',
    '| Check | Target | Result |', '|---|---|---|',
    `| First passage given to the model is from the latest document | 100% | ${share('accFirstPassageLatest')} |`,
    `| Answer taken from the latest document, figure correct | 100% | ${share('accAnsweredFromLatest')} |`,
    `| Figures not present in any cited passage | zero | ${withAnswers ? extraFigures : '- (run with --answers)'} |`,
    `| Document name and date stated in the answer | every answer | ${share('accDocumentAndDate')} |`,
    `| Older version shown only when asked, or marked Superseded (passages) | every case | ${share('accOlderPassagesMarked')} |`,
    `| Older version shown only when asked, or marked Superseded (answer) | every case | ${share('accOlderOnlyIfAskedOrMarked')} |`,
  ] : []

  const { METRICS_VERSION } = await import('../lib/eval/metrics-version')
  const meta = { at: new Date().toISOString(), metrics_version: METRICS_VERSION, resolved: resolvedFile || null, depth, split: splitWanted, answers: withAnswers, items: rows.length, embedder: process.env.HF_EMBEDDING_MODEL, collection: process.env.QDRANT_BYLAWS_COLLECTION }
  fs.writeFileSync(path.join(outDir, `${stamp}.json`), JSON.stringify({ meta, report, rows }, null, 2))
  const pct = (w: { p: number; low: number; high: number } | null) => (w ? `${(w.p * 100).toFixed(1)}% [${(w.low * 100).toFixed(1)}-${(w.high * 100).toFixed(1)}]` : '-')
  const md = [
    `# Gold-set run ${meta.at}`, '', `Split ${splitWanted}; answers ${withAnswers ? 'on' : 'off'}; ${rows.length} items; ${meta.embedder} on ${meta.collection}.`, '',
    '| Slice | n | Recall@10 | MRR | Numeric correct | Fatal | Abstain | Over-abstain | Gated |', '|---|---|---|---|---|---|---|---|---|',
    ...report.map((s) => `| ${s.slice} | ${s.n} | ${pct(s.recallAt10)} | ${s.mrr?.toFixed(3) ?? '-'} | ${pct(s.numericCorrect)} | ${s.numericFatal ?? '-'} | ${pct(s.abstention)} | ${pct(s.overAbstention)} | ${s.gated ? 'yes' : 'reported only'} |`),
    ...acceptance,
    ...(resolved ? passageTable(rows, depth) : []),
    ...(withAnswers ? [
      '', '## Answers (CRAG scoring: correct +1, abstained 0, wrong -1; text answers are scored by the judge step)', '',
      '| Slice | n scored | Correct | Abstained | Wrong | Score | Figures not in cited passages |', '|---|---|---|---|---|---|---|',
      ...report.filter((s) => s.scored).map((s) => `| ${s.slice} | ${s.scored} | ${pct(s.correct)} | ${pct(s.abstainedShare)} | ${pct(s.wrong)} | ${s.score?.toFixed(3)} | ${s.extraFigures} |`),
    ] : []),
  ].join('\n')
  fs.writeFileSync(path.join(outDir, `${stamp}.md`), md + '\n')
  console.log(md)
}

/** Passage-level retrieval per stage (resolved gold): means over items; text-absent units stay in. */
function passageTable(rows: Array<Record<string, unknown>>, k: number): string[] {
  type M = Record<string, { recall: Record<string, number>; ndcg10: number; mrr100: number; contextRecall?: number }>
  const withM = rows.filter((r) => r.retrieval_metrics) as Array<Record<string, unknown> & { retrieval_metrics: M }>
  const absent = withM.reduce((n, r) => n + Number(r.gold_units_text_absent ?? 0), 0)
  const units = withM.reduce((n, r) => n + Number(r.gold_units ?? 0), 0)
  const ks = ['1', '5', '10', '20', '50', '100'].filter((x) => Number(x) <= k)
  const mean = (xs: number[]) => (xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(3) : '-')
  const out = ['', `## Passage-level retrieval (resolved gold; ${withM.length} items, ${units} evidence units, ${absent} text-absent and counted as misses; depth ${k})`, '',
    `| Stage | ${ks.map((x) => `R@${x}`).join(' | ')} | nDCG@10 | MRR@100 | Context recall |`, `|---|${ks.map(() => '---|').join('')}---|---|---|`]
  for (const stage of ['retrieved', 'final-context']) {
    const ms = withM.map((r) => r.retrieval_metrics[stage]).filter((m): m is M[string] => !!m)
    if (!ms.length) continue
    out.push(`| ${stage} | ${ks.map((x) => mean(ms.map((m) => m.recall[x] ?? 0))).join(' | ')} | ${mean(ms.map((m) => m.ndcg10))} | ${mean(ms.map((m) => m.mrr100))} | ${stage === 'final-context' ? mean(ms.map((m) => m.contextRecall ?? 0)) : '-'} |`)
  }
  return out
}

/** CRAG-style totals of a slice (rows with an outcome other than unscored). */
function crag(rs: Array<Record<string, unknown>>) {
  const scored = rs.filter((r) => r.outcome === 'correct' || r.outcome === 'abstained' || r.outcome === 'wrong')
  const n = scored.length
  const count = (o: string) => scored.filter((r) => r.outcome === o).length
  const w = (k: number) => {
    if (!n) return null
    const p = k / n, z = 1.96, d = 1 + (z * z) / n, c = (p + (z * z) / (2 * n)) / d
    const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d
    return { p, low: Math.max(0, c - h), high: Math.min(1, c + h) }
  }
  return {
    scored: n,
    correct: w(count('correct')), abstainedShare: w(count('abstained')), wrong: w(count('wrong')),
    score: n ? (count('correct') - count('wrong')) / n : null,
    extraFigures: rs.reduce((k, r) => k + (Array.isArray(r.figuresNotInCited) ? (r.figuresNotInCited as unknown[]).length : 0), 0),
  }
}

/** Registry rows with their duplicate link (evidence.review.duplicateOf), read-only; empty when the database cannot be read. */
async function registryCopies(orgId: string, runWithOrg: typeof import('../lib/tenant-context').runWithOrg) {
  try {
    const { prisma } = await import('../lib/db')
    const rows = await runWithOrg(orgId, () => prisma.ragDocument.findMany({
      where: { organizationId: orgId, collection: 'bylaws', reviewStatus: 'approved' },
      select: { path: true, fileName: true, evidence: true },
    }))
    return rows.map((r) => {
      const dup = (r.evidence as { review?: { duplicateOf?: unknown } } | null)?.review?.duplicateOf
      return { path: r.path, fileName: r.fileName, duplicateOf: typeof dup === 'string' ? dup : null }
    })
  } catch (e) {
    console.warn('eval-run: registry copies not read:', (e as Error).message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>').slice(0, 160))
    return []
  }
}

// A long run must not die on one stray rejection (9 Dec: exit 1, no message,
// after 56 of 710 rows). Logged with its stack, so the cause can be fixed.
process.on('unhandledRejection', (e) => {
  console.error('[eval-run] unhandled rejection (run continues):', e instanceof Error ? e.stack?.slice(0, 1200) : e)
})
main().catch((e) => { console.error(e instanceof Error ? e.message.slice(0, 300) : e); process.exit(1) })
