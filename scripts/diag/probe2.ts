import fs from 'node:fs'
for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}
async function main() {
  const coll = process.argv[2]!
  const { getClient } = await import('../../lib/rag/qdrant')
  const c = getClient()
  const r = await c.scroll(coll, { limit: Number(process.argv[3] ?? 2), with_payload: true, with_vector: false, filter: process.argv[4] ? { must: [{ key: 'fileName', match: { value: process.argv[4] } }] } : undefined })
  for (const p of r.points) { const pl = { ...(p.payload as any) }; const t = String(pl.text); delete pl.text; console.log(JSON.stringify(pl).slice(0, 900)); console.log('TEXT(' + t.length + '):', t.slice(0, 1500)); console.log('---') }
}
main().catch((e) => { console.error((e as Error).message.slice(0, 300)); process.exit(1) })
