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
  case?: { state?: string; area?: 'central' | 'all-states' }
  expected?: { value?: string; unit?: string }
  expected_behaviour?: string
  source?: { file: string; page: number; same_content?: string[] }
  older_source?: { file: string; value?: string; same_content?: string[] }
  asks_history?: boolean
  split?: string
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
  return items.filter((i) => splitWanted === 'all' || (i.split ?? 'dev') === splitWanted)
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
  const { runWithOrg } = await import('../lib/tenant-context')

  // Same-content copies (one PDF under two names) count as the document
  // itself: the item's own list plus the registry's duplicate links.
  const registry = items.some((i) => i.older_source) ? await registryCopies(org, runWithOrg) : []
  const copiesOf = (file: string, listed: string[] = []) => [...new Set([...listed, ...acc.sameContentCopies(registry, file)])].filter((f) => f.toLowerCase() !== file.toLowerCase()).sort()

  const rows: Array<Record<string, unknown>> = []
  for (const item of items) {
    const row: Record<string, unknown> = { id: item.id, type: item.type, language: item.language, state: item.case?.state ?? null, split: item.split ?? 'dev' }
    try {
      const scope = item.case?.state ? { state: item.case.state } : { area: item.case?.area ?? 'all-states' as const }
      const r = await runWithOrg(org, () => ans.retrieve('bylaws', item.question, 8, scope))
      if (item.source?.file) row.rank = sc.firstHitRank(r.passages.map((p) => p.fileName), item.source.file)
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
        // Kept in the report (not the .md) so a failing check can be read against the answer and its passages.
        row.answer = text
        row.answerFrom = out.retrieval?.passages.slice(0, ans.passagesInContext(out.retrieval.passages)).map((p) => p.fileName) ?? []
        if (item.type === 'numeric' && item.expected?.value) {
          row.numeric = sc.scoreNumeric(text, { value: item.expected.value, unit: (item.expected.unit ?? 'none') as never }).verdict
        }
        if (item.expected_behaviour === 'abstain') row.abstainedCorrectly = sc.isAbstention(text)
        if (item.expected_behaviour === 'clarify') row.clarified = sc.isClarification(text)
        if (item.type === 'numeric' || item.type === 'text') row.overAbstained = sc.isAbstention(text)
        row.cited = ans.answerReferences(text, out.retrieval?.passages ?? [], 'bylaws').length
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
    ...acceptance,
  ].join('\n')
  fs.writeFileSync(path.join(outDir, `${stamp}.md`), md + '\n')
  console.log(md)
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
