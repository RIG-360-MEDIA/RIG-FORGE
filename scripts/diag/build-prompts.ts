/** Oracle ablation: build the exact answer prompts (lib/rag/answer.ts) for each context. */
import fs from 'node:fs'
import { QdrantClient } from '@qdrant/js-client-rest'
for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}
const OUT = 'D:/dev/_output/rig-forge/2026-12-13/diagnosis/oracle/'
async function firstPayloads(): Promise<Array<Record<string, unknown>>> {
  const u = new URL(process.env.QDRANT_URL!)
  const headers = { 'CF-Access-Client-Id': process.env.CF_ACCESS_CLIENT_ID!, 'CF-Access-Client-Secret': process.env.CF_ACCESS_CLIENT_SECRET! }
  const c = new QdrantClient({ url: `${u.protocol}//${u.host}`, apiKey: process.env.QDRANT_API_KEY || undefined, port: u.port ? undefined : null, prefix: u.pathname.replace(/\/+$/, '') || undefined, headers, checkCompatibility: false })
  const out: Array<Record<string, unknown>> = []
  let offset: any
  for (;;) {
    const res = await c.scroll(process.env.QDRANT_BYLAWS_COLLECTION!, { filter: { must: [{ key: 'chunkIndex', match: { value: 0 } }] }, with_payload: true, with_vector: false, limit: 500, ...(offset !== undefined ? { offset } : {}) })
    for (const p of res.points) out.push(p.payload as Record<string, unknown>)
    if (res.next_page_offset == null) break
    offset = res.next_page_offset
  }
  return out
}
async function main() {
  const ans = await import('../../lib/rag/answer')
  const { versionIndexFrom, versionOf } = await import('../../lib/rag/versions')
  const { messagesTokens } = await import('../../lib/llm/token-budget')
  const idx = versionIndexFrom(await firstPayloads())
  const ctxs = JSON.parse(fs.readFileSync(OUT + 'contexts.json', 'utf8'))
  const gold = new Map<string, any>()
  for (const l of fs.readFileSync('D:/dev/_output/rig-forge/2026-12-09/testset/accepted/gold.jsonl', 'utf8').split(/\r?\n/)) if (l.trim()) { const g = JSON.parse(l); gold.set(g.id, g) }
  const out = fs.createWriteStream(OUT + 'prompts.jsonl')
  const stats = { n: 0, cut: 0, empty: 0 }
  for (const c of ctxs) {
    const item = gold.get(c.id)
    const oneState = item.case?.state && !item.case.state.includes('/') ? item.case.state : null
    const scope = oneState ? { state: oneState } : { area: item.case?.area ?? ('all-states' as const) }
    for (const ctx of ['o1', 'o2', 'o3'] as const) {
      const src = c[ctx] as Array<{ path: string; fileName: string; chunkIndex: number; text: string }>
      const noGold = (ctx !== 'o3') && !src.length
      if (!src.length || (ctx === 'o3' && !src.length)) { out.write(JSON.stringify({ id: c.id, ctx, empty: true }) + '\n'); stats.empty++; continue }
      const passages = src.map((p, i) => ({ server: 'WD', path: p.path, fileName: p.fileName, chunkIndex: p.chunkIndex, score: 1 - i * 0.001, text: p.text, ...versionOf(p.path, idx, null) }))
      const r = { source: 'bylaws' as const, query: item.question, passages, requirement: null, allMatched: true, ...scope }
      const q = ans.questionForAnswer(item.question, item.question)
      const full = ans.buildAnswerMessages(r as any, q, [], 'Forge')
      const fit = ans.fitRetrieval(r as any, (x) => ans.buildAnswerMessages(x, q, [], 'Forge'), ans.ANSWER_MAX_OUTPUT_TOKENS, 3)
      const fitMsgs = ans.buildAnswerMessages(fit, q, [], 'Forge')
      const shown = ans.passagesInContext(passages as any)
      stats.n++
      if (fit.passages.length < shown) stats.cut++
      out.write(JSON.stringify({ id: c.id, ctx, nPassages: passages.length, shown, fitN: fit.passages.length, tokFull: messagesTokens(full), tokFit: messagesTokens(fitMsgs), full, fit: fitMsgs, noGold }) + '\n')
    }
  }
  out.end(); console.log(stats)
}
main().catch((e) => { console.error(e); process.exit(1) })
