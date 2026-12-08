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
 */
import fs from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const envFile = opt('env', '.env.local')
const org = opt('org', 'trijya')
const splitWanted = opt('split', 'dev')
const withAnswers = argv.includes('--answers')

for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}

interface Item {
  id: string
  type: string
  question: string
  language: string
  case?: { state?: string }
  expected?: { value?: string; unit?: string }
  expected_behaviour?: string
  source?: { file: string; page: number }
  split?: string
}

function loadItems(): Item[] {
  const dir = opt('data', path.join('eval', 'data'))
  const items: Item[] = []
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl') && x !== 'TEMPLATE.jsonl')) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) if (line.trim()) items.push(JSON.parse(line) as Item)
  }
  return items.filter((i) => splitWanted === 'all' || (i.split ?? 'dev') === splitWanted)
}

async function main() {
  const items = loadItems()
  if (!items.length) {
    console.log('eval-run: no gold items yet (eval/data/*.jsonl besides TEMPLATE). Architects write them per eval/guideline.md.')
    return
  }
  const ans = await import('../lib/rag/answer')
  const sc = await import('../lib/eval/scorers')
  const { runWithOrg } = await import('../lib/tenant-context')

  const rows: Array<Record<string, unknown>> = []
  for (const item of items) {
    const row: Record<string, unknown> = { id: item.id, type: item.type, language: item.language, state: item.case?.state ?? null, split: item.split ?? 'dev' }
    try {
      const r = await runWithOrg(org, () => ans.retrieve('bylaws', item.question, 8, item.case?.state ? { state: item.case.state } : { area: 'all-states' }))
      if (item.source?.file) row.rank = sc.firstHitRank(r.passages.map((p) => p.fileName), item.source.file)
      if (withAnswers) {
        let text = ''
        const out = await runWithOrg(org, () => ans.answerNeverNotFound({
          first: r, second: ans.widerRetrieval(r), question: item.question, history: [], orgName: 'Forge', emit: (d) => { text += d },
        }))
        text = out.text || text
        if (item.type === 'numeric' && item.expected?.value) {
          row.numeric = sc.scoreNumeric(text, { value: item.expected.value, unit: (item.expected.unit ?? 'none') as never }).verdict
        }
        if (item.expected_behaviour === 'abstain') row.abstainedCorrectly = sc.isAbstention(text)
        if (item.expected_behaviour === 'clarify') row.clarified = sc.isClarification(text)
        if (item.type === 'numeric' || item.type === 'text') row.overAbstained = sc.isAbstention(text)
        row.cited = ans.answerReferences(text, out.retrieval?.passages ?? [], 'bylaws').length
      }
    } catch (e) {
      row.error = e instanceof Error ? e.message.slice(0, 200) : 'failed'
    }
    rows.push(row)
  }

  // Slices: overall, by type, language, state.
  const slices = new Map<string, Array<Record<string, unknown>>>()
  const add = (k: string, r: Record<string, unknown>) => { if (!slices.has(k)) slices.set(k, []); slices.get(k)!.push(r) }
  for (const r of rows) {
    add('all', r)
    add(`type:${r.type}`, r)
    add(`language:${r.language}`, r)
    if (r.state) add(`state:${r.state}`, r)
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
    }
  })

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const outDir = path.join('eval', 'reports')
  fs.mkdirSync(outDir, { recursive: true })
  const meta = { at: new Date().toISOString(), split: splitWanted, answers: withAnswers, items: rows.length, embedder: process.env.HF_EMBEDDING_MODEL, collection: process.env.QDRANT_BYLAWS_COLLECTION }
  fs.writeFileSync(path.join(outDir, `${stamp}.json`), JSON.stringify({ meta, report, rows }, null, 2))
  const pct = (w: { p: number; low: number; high: number } | null) => (w ? `${(w.p * 100).toFixed(1)}% [${(w.low * 100).toFixed(1)}-${(w.high * 100).toFixed(1)}]` : '-')
  const md = [
    `# Gold-set run ${meta.at}`, '', `Split ${splitWanted}; answers ${withAnswers ? 'on' : 'off'}; ${rows.length} items; ${meta.embedder} on ${meta.collection}.`, '',
    '| Slice | n | Recall@10 | MRR | Numeric correct | Fatal | Abstain | Over-abstain | Gated |', '|---|---|---|---|---|---|---|---|---|',
    ...report.map((s) => `| ${s.slice} | ${s.n} | ${pct(s.recallAt10)} | ${s.mrr?.toFixed(3) ?? '-'} | ${pct(s.numericCorrect)} | ${s.numericFatal ?? '-'} | ${pct(s.abstention)} | ${pct(s.overAbstention)} | ${s.gated ? 'yes' : 'reported only'} |`),
  ].join('\n')
  fs.writeFileSync(path.join(outDir, `${stamp}.md`), md + '\n')
  console.log(md)
}

main().catch((e) => { console.error(e instanceof Error ? e.message.slice(0, 300) : e); process.exit(1) })
