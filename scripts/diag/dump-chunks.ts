import fs from 'node:fs'
import { QdrantClient } from '@qdrant/js-client-rest'
for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}
async function main() {
  const u = new URL(process.env.QDRANT_URL!)
  const port = u.port ? undefined : null
  const prefix = u.pathname.replace(/\/+$/, '') || undefined
  const headers = { 'CF-Access-Client-Id': process.env.CF_ACCESS_CLIENT_ID!, 'CF-Access-Client-Secret': process.env.CF_ACCESS_CLIENT_SECRET! }
  const c = new QdrantClient({ url: `${u.protocol}//${u.host}`, apiKey: process.env.QDRANT_API_KEY || undefined, port, prefix, headers, checkCompatibility: false })
  const coll = process.env.QDRANT_BYLAWS_COLLECTION!
  const out = fs.createWriteStream(process.argv[2]!)
  let offset: any, n = 0
  for (;;) {
    const res = await c.scroll(coll, { with_payload: ['path', 'fileName', 'chunkIndex', 'text', 'jurisdictionState', 'year', 'status', 'docType', 'superseded'], with_vector: false, limit: 500, ...(offset !== undefined ? { offset } : {}) })
    for (const p of res.points) { out.write(JSON.stringify(p.payload) + '\n'); n++ }
    if (n % 5000 < 500) console.error('points', n)
    if (res.next_page_offset == null) break
    offset = res.next_page_offset
  }
  out.end(); console.error('done', n, coll)
}
main().catch((e) => { console.error(e.message); process.exit(1) })
