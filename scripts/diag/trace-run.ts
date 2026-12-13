/**
 * Stage trace for the bylaws answer diagnosis (13 Dec 2026). Local only.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/diag/trace-run.ts --out <file.jsonl>
 *     [--collection <name>] [--answers] [--concurrency 2] [--ids-file <run-ids.txt>]
 *     [--set gold|variants|both]
 *
 * Runs the real pipeline (lib/rag/answer.ts retrieve + answerNeverNotFound, the
 * same calls and scope as scripts/eval-run.ts) with the trace hook
 * (lib/rag/trace.ts) recording every stage, plus an unfiltered dense top-100
 * and the gold passage's identity, score and rank. Read-only on Qdrant.
 */
import fs from 'node:fs'
import path from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}
if (opt('collection', '')) process.env.QDRANT_BYLAWS_COLLECTION = opt('collection', '')
const COLL = process.env.QDRANT_BYLAWS_COLLECTION!
const EXACT = process.env.DIAG_QDRANT_EXACT === '1'
const withAnswers = argv.includes('--answers')
const concurrency = Math.min(2, Math.max(1, Number(opt('concurrency', '1'))))
const outFile = opt('out', '')
if (!outFile) throw new Error('--out is required')
const TS = 'D:/dev/_output/rig-forge/2026-12-09/testset'
const idsFile = opt('ids-file', `${TS}/accepted/run-ids.txt`)
const setWanted = opt('set', 'both')
const cacheDir = opt('cache', path.join(path.dirname(outFile), 'gold-chunks-cache', COLL))

interface Evidence { file: string; page?: number; quote?: string }
interface Item {
  id: string; type: string; question: string; language: string; category?: string; difficulty?: { level?: number }
  case?: { state?: string; area?: 'central' | 'all-states' }; expected?: { value?: string; unit?: string; numbers?: unknown }
  expected_behaviour?: string; source?: { file?: string; page?: number; same_content?: string[] } | null; evidence?: Evidence[]
  variant_of?: string; variant?: string
}

// ── fuzzy text match ────────────────────────────────────────────────────────
const words = (t: string) => t.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
const grams = (w: string[], k: number) => { const s = new Set<string>(); for (let i = 0; i + k <= w.length; i++) s.add(w.slice(i, i + k).join(' ')); return s }
/** Share of the quote's word trigrams (words when short) found in the text. */
function quoteScore(quote: string, text: string): number {
  const q = words(quote), t = words(text)
  if (!q.length || !t.length) return 0
  const k = q.length >= 6 ? 3 : 1
  const qs = grams(q, k), ts = grams(t, k)
  let hit = 0
  for (const g of qs) if (ts.has(g)) hit++
  return qs.size ? hit / qs.size : 0
}

// ── gold chunk index ────────────────────────────────────────────────────────
interface Chunk { id: string; path: string; fileName: string; chunkIndex: number; text: string }
const registry: Array<{ id: string; fileName: string }> = JSON.parse(fs.readFileSync(`${TS}/registry-pack.json`, 'utf8'))
function pageText(fileName: string, page?: number): string | null {
  if (!page) return null
  for (const r of registry.filter((x) => x.fileName.toLowerCase() === fileName.toLowerCase())) {
    const f = `${TS}/labels/pages/${r.id}-p${page}.txt`
    if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8')
  }
  return null
}

const als = new AsyncLocalStorage<{ events: Array<Record<string, unknown>>; gold: Gold }>()
interface Gold {
  files: Set<string> // lower-case file names
  keys: Set<string> // path#chunkIndex
  texts: string[] // gold chunk texts
  quotes: string[] // quotes that matched (method quote)
  method: 'quote' | 'page' | 'none' | 'no-evidence'
}
const keyOf = (h: { path: string; chunkIndex: number }) => `${h.path}#${h.chunkIndex}`
function isGold(h: { path?: string; chunkIndex?: number; text?: string }, g: Gold): boolean {
  if (h.path !== undefined && h.chunkIndex !== undefined && g.keys.has(keyOf(h as { path: string; chunkIndex: number }))) return true
  if (!h.text) return false
  if (g.quotes.some((q) => quoteScore(q, h.text!) >= 0.6)) return true
  // A same-content copy of a gold chunk (another file's copy of it).
  return g.texts.some((t) => quoteScore(h.text!, t) >= 0.85 && quoteScore(t, h.text!) >= 0.85)
}
const isGoldFile = (h: { fileName?: string }, g: Gold) => !!h.fileName && g.files.has(h.fileName.toLowerCase())

type Hit = { path?: string; fileName?: string; chunkIndex?: number; score?: number; text?: string; matchedRow?: string; rescued?: boolean; rerank?: number | null; why?: string }
function summarise(hits: Hit[], g: Gold, top = 10) {
  let goldRank: number | null = null, goldFileRank: number | null = null, goldScore: number | null = null, goldWhy: string | null = null
  hits.forEach((h, i) => {
    if (goldRank === null && isGold(h, g)) { goldRank = i + 1; goldScore = h.score ?? null; goldWhy = h.why ?? null }
    if (goldFileRank === null && isGoldFile(h, g)) goldFileRank = i + 1
  })
  return {
    n: hits.length, goldRank, goldFileRank, goldScore, ...(goldWhy ? { goldWhy } : {}),
    top: hits.slice(0, top).map((h) => ({ f: h.fileName, c: h.chunkIndex, s: h.score !== undefined ? Number(h.score.toFixed(4)) : undefined, ...(h.rescued ? { r: 1 } : {}), ...(h.rerank !== undefined && h.rerank !== null ? { rr: Number(h.rerank.toFixed(3)) } : {}), ...(h.why ? { why: h.why } : {}), ...(isGold(h, g) ? { gold: 1 } : {}) })),
  }
}
function pathsSummary(paths: string[] | null, g: Gold) {
  if (!paths) return null
  const goldPaths = paths.filter((p) => g.files.has((p.split('/').pop() ?? '').toLowerCase()))
  return { n: paths.length, goldFileInScope: goldPaths.length > 0, goldPaths }
}

;(globalThis as { __ragTrace?: unknown }).__ragTrace = (stage: string, data: Record<string, unknown>) => {
  const st = als.getStore()
  if (!st) return
  const out: Record<string, unknown> = { stage }
  for (const [k, v] of Object.entries(data)) {
    if (Array.isArray(v) && v.length && typeof v[0] === 'object' && v[0] && ('chunkIndex' in v[0] || 'text' in v[0])) out[k] = summarise(v as Hit[], st.gold)
    else if ((k === 'paths' || k === 'preferred') && (Array.isArray(v) || v === null)) out[k] = pathsSummary(v as string[] | null, st.gold)
    else if (typeof v === 'string') out[k] = v.length > 4000 ? v.slice(0, 4000) + '…' : v
    else out[k] = v
  }
  st.events.push(out)
}

async function main() {
  const { getClient } = await import('../../lib/rag/qdrant')
  const ans = await import('../../lib/rag/answer')
  const sc = await import('../../lib/eval/scorers')
  const { embedQuery } = await import('../../lib/rag/embeddings')
  const { analyzeQuery, describeConstraints } = await import('../../lib/rag/query-match')
  const { asksForHistory } = await import('../../lib/rag/versions')
  const { placesIn } = await import('../../lib/rag/place')
  const { planDocumentQuery } = await import('../../lib/rag/understand')
  const { dedupePassages } = await import('../../lib/rag/dedupe')
  const { isModelRegulation } = await import('../../lib/rag/regions')
  const { runWithOrg, getOrgId } = await import('../../lib/tenant-context')
  const client = getClient()
  const org = 'trijya'
  const orgId = await runWithOrg(org, () => getOrgId())
  const orgFilter = { key: 'organizationId', match: { value: orgId } }

  const ids = new Set(fs.readFileSync(idsFile, 'utf8').split(/\s+/).filter(Boolean))
  const read = (f: string) => fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as Item)
  const all = [
    ...(setWanted !== 'variants' ? read(`${TS}/accepted/gold.jsonl`) : []),
    ...(setWanted !== 'gold' ? read(`${TS}/accepted/variants.jsonl`) : []),
  ].filter((i) => ids.has(i.id))
  const done = new Set<string>()
  if (fs.existsSync(outFile)) for (const l of fs.readFileSync(outFile, 'utf8').split(/\r?\n/)) if (l.trim()) done.add(JSON.parse(l).id)
  const todo = all.filter((i) => !done.has(i.id))
  console.log(`trace-run: ${COLL}; ${all.length} items, ${done.size} done, answers ${withAnswers}, concurrency ${concurrency}`)
  fs.mkdirSync(cacheDir, { recursive: true })

  // Chunks of one file name, from the collection (cached on disk).
  const fileChunks = new Map<string, Promise<Chunk[]>>()
  const chunksOf = (fileName: string): Promise<Chunk[]> => {
    const k = fileName.toLowerCase()
    let p = fileChunks.get(k)
    if (!p) {
      p = (async () => {
        const cf = path.join(cacheDir, k.replace(/[^\w.-]+/g, '_').slice(0, 150) + '.json')
        if (fs.existsSync(cf)) return JSON.parse(fs.readFileSync(cf, 'utf8')) as Chunk[]
        const out: Chunk[] = []
        let offset: string | number | undefined
        do {
          const r = await client.scroll(COLL, { limit: 512, with_payload: ['path', 'fileName', 'chunkIndex', 'text'], with_vector: false, offset, filter: { must: [orgFilter, { key: 'fileName', match: { value: fileName } }] } }) as { points: Array<{ id: string | number; payload: Record<string, unknown> }>; next_page_offset?: string | number | null }
          for (const pt of r.points) out.push({ id: String(pt.id), path: String(pt.payload.path), fileName: String(pt.payload.fileName), chunkIndex: Number(pt.payload.chunkIndex), text: String(pt.payload.text ?? '') })
          offset = r.next_page_offset ?? undefined
        } while (offset !== undefined)
        fs.writeFileSync(cf, JSON.stringify(out))
        return out
      })()
      fileChunks.set(k, p)
    }
    return p
  }

  async function goldFor(item: Item) {
    const ev = (item.evidence ?? []).filter((e) => e.file)
    const files = new Set<string>([item.source?.file, ...(item.source?.same_content ?? []), ...ev.map((e) => e.file)].filter((x): x is string => !!x).map((x) => x.toLowerCase()))
    const g: Gold = { files, keys: new Set(), texts: [], quotes: [], method: ev.length ? 'none' : 'no-evidence' }
    const fileInfo: Array<{ file: string; chunks: number }> = []
    const picks: Array<Record<string, unknown>> = []
    const ids: string[] = []
    for (const f of files) {
      const orig = [item.source?.file, ...(item.source?.same_content ?? []), ...ev.map((e) => e.file)].find((x) => x && x.toLowerCase() === f)!
      fileInfo.push({ file: orig, chunks: (await chunksOf(orig)).length })
    }
    for (const e of ev) {
      const chunks = (await Promise.all([...files].map((f) => chunksOf([item.source?.file, ...(item.source?.same_content ?? []), ...ev.map((x) => x.file)].find((x) => x && x.toLowerCase() === f)!)))).flat()
      if (!chunks.length) { picks.push({ file: e.file, page: e.page, method: 'file-absent' }); continue }
      let best: Chunk | null = null, bs = 0
      if (e.quote) for (const c of chunks) { const s = quoteScore(e.quote, c.text); if (s > bs) { bs = s; best = c } }
      if (best && bs >= 0.6) {
        g.keys.add(keyOf(best)); g.texts.push(best.text); g.quotes.push(e.quote!); ids.push(best.id)
        if (g.method !== 'quote') g.method = 'quote'
        picks.push({ file: e.file, page: e.page, method: 'quote', score: Number(bs.toFixed(3)), key: keyOf(best) })
        continue
      }
      const pt = pageText(e.file, e.page)
      let pb: Chunk | null = null, ps = 0
      if (pt && words(pt).length >= 20) for (const c of chunks.filter((c) => c.fileName.toLowerCase() === e.file.toLowerCase())) { const s = quoteScore(c.text, pt); if (s > ps) { ps = s; pb = c } }
      if (pb && ps >= 0.5) {
        g.keys.add(keyOf(pb)); g.texts.push(pb.text); ids.push(pb.id)
        if (g.method === 'none') g.method = 'page'
        picks.push({ file: e.file, page: e.page, method: 'page', score: Number(ps.toFixed(3)), quoteBest: Number(bs.toFixed(3)), key: keyOf(pb) })
      } else {
        picks.push({ file: e.file, page: e.page, method: 'none', quoteBest: Number(bs.toFixed(3)), pageText: pt ? words(pt).length : null, pageBest: Number(ps.toFixed(3)) })
      }
    }
    return { g, fileInfo, picks, ids: [...new Set(ids)] }
  }

  let finished = 0
  const runOne = async (item: Item) => {
    const t0 = Date.now()
    const { g, fileInfo, picks, ids: goldIds } = await goldFor(item)
    const row: Record<string, unknown> = {
      id: item.id, collection: COLL, exact: EXACT, type: item.type, category: item.category ?? null, difficulty: item.difficulty?.level ?? null,
      language: item.language, state: item.case?.state ?? null, area: item.case?.area ?? null, behaviour: item.expected_behaviour ?? null,
      variantOf: item.variant_of ?? null, variant: item.variant ?? null, question: item.question,
      gold: { method: g.method, files: fileInfo, picks, goldFileIndexed: fileInfo.some((f) => f.chunks > 0) },
    }
    const events: Array<Record<string, unknown>> = []
    await als.run({ events, gold: g }, async () => {
      try {
        // Query understanding (chat path; the eval and the Bylaws tab take the state from the dropdown).
        const c = analyzeQuery(item.question)
        let plan: Record<string, unknown>
        try {
          const p = await runWithOrg(org, () => planDocumentQuery({ content: item.question, previous: null, available: { bylaws: true, nas: false }, statesWithBylaws: () => ans.bylawsStatesWithOwnDocuments() }))
          plan = { kind: p.kind, ...(p.kind === 'search' ? { state: p.state ?? null, query: p.query, condensed: p.condensed } : p.kind === 'reply' ? { reason: p.reason } : {}) }
        } catch (e) { plan = { error: (e as Error).message.slice(0, 160) } }
        row.understanding = {
          topics: c.topics, uses: c.uses, area: c.area, height: c.height, road: c.road, describe: describeConstraints(c),
          history: asksForHistory(item.question), places: placesIn(item.question).states, chatPlan: plan,
        }
        // Raw dense top-100: no threshold, no scope, no dedupe.
        const vector = await embedQuery(item.question)
        const raw = await client.search(COLL, { vector, limit: 100, filter: { must: [orgFilter] }, with_payload: ['path', 'fileName', 'chunkIndex', 'text'], ...(EXACT ? { params: { exact: true } } : {}) }) as Array<{ id: string | number; score: number; payload: Record<string, unknown> }>
        const rawHits = raw.map((r) => ({ id: String(r.id), score: r.score, path: String(r.payload.path), fileName: String(r.payload.fileName), chunkIndex: Number(r.payload.chunkIndex), text: String(r.payload.text ?? '') }))
        const top8 = rawHits.slice(0, 8)
        const distinct8 = dedupePassages(top8, Infinity)
        row.rawDense = {
          ...summarise(rawHits, g, 100),
          top1Score: rawHits[0]?.score ?? null, scoreAt8: rawHits[7]?.score ?? null,
          above082: rawHits.filter((h) => h.score >= 0.82).length,
          top8Copies: 8 - distinct8.length, top8Files: new Set(top8.map((h) => h.fileName)).size,
          top8Model: top8.filter((h) => isModelRegulation(h.path) || isModelRegulation(h.fileName)).length,
        }
        // The gold chunks' own scores and exact rank in the whole collection (cap 600).
        if (goldIds.length) {
          const gs = await client.search(COLL, { vector, limit: goldIds.length, filter: { must: [orgFilter, { has_id: goldIds }] }, with_payload: false }) as Array<{ id: string | number; score: number }>
          const best = Math.max(...gs.map((x) => x.score))
          const above = await client.search(COLL, { vector, limit: 600, filter: { must: [orgFilter] }, score_threshold: best, with_payload: false, ...(EXACT ? { params: { exact: true } } : {}) }) as unknown[]
          row.goldScores = { scores: gs.map((x) => Number(x.score.toFixed(4))), best: Number(best.toFixed(4)), rankInCollection: above.length >= 600 ? '>600' : above.length || 1 }
        }
        // The best chunk of the gold FILE (any chunk) and its rank.
        if (g.files.size) {
          const fnames = fileInfo.filter((f) => f.chunks > 0).map((f) => f.file)
          if (fnames.length) {
            const bf = await client.search(COLL, { vector, limit: 1, filter: { must: [orgFilter, { key: 'fileName', match: { any: fnames } }] }, with_payload: ['fileName', 'chunkIndex'] }) as Array<{ score: number }>
            if (bf[0]) {
              const above = await client.search(COLL, { vector, limit: 600, filter: { must: [orgFilter] }, score_threshold: bf[0].score, with_payload: false, ...(EXACT ? { params: { exact: true } } : {}) }) as unknown[]
              row.goldFileBest = { score: Number(bf[0].score.toFixed(4)), rankInCollection: above.length >= 600 ? '>600' : above.length || 1 }
            }
          }
        }

        // The pipeline, as scripts/eval-run.ts calls it.
        const oneState = item.case?.state && !item.case.state.includes('/') ? item.case.state : null
        const scope = oneState ? { state: oneState } : { area: item.case?.area ?? 'all-states' as const }
        row.scopeUsed = scope
        events.push({ stage: 'attempt', n: 1 })
        const r = await runWithOrg(org, () => ans.retrieve('bylaws', item.question, 8, scope))
        row.first = { ...summarise(r.passages, g, 16), shownInContext: ans.passagesInContext(r.passages), allMatched: r.allMatched, requirement: r.requirement, missing: r.missing ?? null, rescued: !!r.rescued }
        if (withAnswers) {
          let text = ''
          let second: Record<string, unknown> | null = null
          const out = await runWithOrg(org, () => ans.answerNeverNotFound({
            first: r,
            second: async () => {
              events.push({ stage: 'attempt', n: 2 })
              const w = await ans.widerRetrieval(r)()
              second = { ...summarise(w.passages, g, 16), shownInContext: ans.passagesInContext(w.passages), allMatched: w.allMatched, requirement: w.requirement, missing: w.missing ?? null }
              return w
            },
            question: item.question, history: [], orgName: 'Forge', emit: (d) => { text += d },
          }))
          text = out.text || text
          row.second = second
          row.answer = text
          row.notFound = !!out.notFound
          row.provider = out.meta?.provider ?? null
          row.answeredFrom = out.retrieval ? (out.retrieval === r ? 1 : 2) : null
          const behaviour = item.expected_behaviour ?? 'answer'
          const abstained = sc.isAbstention(text) || !text.trim()
          let numeric: string | null = null
          if (item.type === 'numeric' && item.expected?.value) numeric = sc.scoreNumeric(text, { value: item.expected.value, unit: (item.expected.unit ?? 'none') as never, numbers: item.expected.numbers as never }).verdict
          row.numeric = numeric
          row.rerunOutcome = behaviour === 'abstain' ? (abstained ? 'correct' : 'wrong')
            : behaviour === 'clarify' ? (sc.isClarification(text) ? 'correct' : abstained ? 'abstained' : 'wrong')
            : abstained ? 'abstained' : numeric ? (numeric === 'correct' ? 'correct' : numeric === 'missing' ? 'unscored' : 'wrong') : 'unscored'
          // Draft scored like the answer (numeric items), to tell generation from the check.
          const drafts = events.filter((e) => e.stage === 'answer.draft').map((e) => String(e.text ?? ''))
          if (item.type === 'numeric' && item.expected?.value) row.draftNumeric = drafts.map((d) => d.startsWith('NOT_IN_DOCUMENTS') ? 'refused' : sc.scoreNumeric(d, { value: item.expected!.value!, unit: (item.expected!.unit ?? 'none') as never, numbers: item.expected!.numbers as never }).verdict)
        } else {
          events.push({ stage: 'attempt', n: 2 })
          const w = await runWithOrg(org, () => ans.widerRetrieval(r)())
          row.second = { ...summarise(w.passages, g, 16), shownInContext: ans.passagesInContext(w.passages), allMatched: w.allMatched, requirement: w.requirement, missing: w.missing ?? null }
        }
      } catch (e) {
        row.error = (e as Error).message.replace(/https?:\/\/\S+/g, '<url>').slice(0, 300)
      }
    })
    row.events = events
    row.ms = Date.now() - t0
    fs.appendFileSync(outFile, JSON.stringify(row) + '\n')
    finished++
    if (finished % 10 === 0 || finished === todo.length) console.log(`trace-run: ${finished}/${todo.length} (${new Date().toISOString().slice(11, 19)})`)
  }
  let next = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
    while (next < todo.length) await runOne(todo[next++]!)
  }))
}
process.on('unhandledRejection', (e) => { console.error('[trace-run] unhandled rejection:', e instanceof Error ? e.message.slice(0, 300) : e) })
main().catch((e) => { console.error((e as Error).message.slice(0, 300)); process.exit(1) })
