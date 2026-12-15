/**
 * Over-fetch cost (red team 9 Dec, MINOR): time and payloads of the pool
 * search at RAG_DUP_OVERFETCH=1 and =3, and how many copies dedupe removes.
 *   RAG_DUP_OVERFETCH=3 node node_modules/tsx/dist/cli.mjs scripts/eval/measure-overfetch.ts
 */
import fs from 'node:fs'

for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}

const QUERIES = [
  'FAR for a 300 sq m residential plot',
  'How far from an aerodrome must a slaughter house be?',
  'parking for an office building of 2000 sq m',
  'setbacks for a 800 sq m commercial plot in Dehradun',
  'आवासीय भूखण्ड 500 वर्गमीटर एफ0ए0आर0',
  'shared parking norms',
]

async function main(): Promise<void> {
  const { searchChunks } = await import('../../lib/rag/qdrant')
  const { embedQuery } = await import('../../lib/rag/embeddings')
  const { BYLAWS_COLLECTION } = await import('../../lib/rag/qdrant')
  const { getOrgId, runWithOrg } = await import('../../lib/tenant-context')
  const id = await runWithOrg(process.env.EVAL_ORG ?? 'trijya', () => getOrgId())
  const times: number[] = []
  let kept = 0
  for (const q of QUERIES) {
    const v = await embedQuery(q)
    await searchChunks(id, v, 200, BYLAWS_COLLECTION, 0.3) // warm
    const t = Date.now()
    const hits = await searchChunks(id, v, 200, BYLAWS_COLLECTION, 0.3)
    times.push(Date.now() - t)
    kept += hits.length
  }
  const sorted = [...times].sort((a, b) => a - b)
  console.log(JSON.stringify({ overfetch: process.env.RAG_DUP_OVERFETCH ?? '3', ms: times, median: sorted[Math.floor(sorted.length / 2)], keptPerSearch: kept / QUERIES.length }))
}

main().catch((e) => { console.error(e); process.exit(1) })
