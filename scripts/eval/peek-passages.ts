/** Print the start of a few indexed passages of one document (triage evidence).
 *   node node_modules/tsx/dist/cli.mjs scripts/eval/peek-passages.ts "<path>" [n] */
import fs from 'node:fs'

for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}

async function main(): Promise<void> {
  const { listDocumentPassages, BYLAWS_COLLECTION } = await import('../../lib/rag/qdrant')
  const { getOrgId, runWithOrg } = await import('../../lib/tenant-context')
  const id = await runWithOrg(process.env.EVAL_ORG ?? 'trijya', () => getOrgId())
  const ps = await listDocumentPassages(id, BYLAWS_COLLECTION, process.argv[2]!, Number(process.argv[3] ?? 40))
  for (const p of ps.slice(10, 13)) console.log(`#${p.chunkIndex}: ${p.text.slice(0, 300).replace(/\s+/g, ' ')}`)
  console.log(`passages read: ${ps.length}`)
}
main().catch((e) => { console.error((e as Error).message); process.exit(1) })
