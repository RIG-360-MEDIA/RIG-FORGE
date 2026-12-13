import fs from 'node:fs'
for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}
async function main() {
  const { listDocumentPassages, BYLAWS_COLLECTION } = await import('../../lib/rag/qdrant')
  const { getOrgId, runWithOrg } = await import('../../lib/tenant-context')
  const id = await runWithOrg(process.env.EVAL_ORG ?? 'trijya', () => getOrgId())
  const reg = JSON.parse(fs.readFileSync('D:/dev/_output/rig-forge/2026-12-09/testset/registry-pack.json', 'utf8'))
  const e = reg.find((r: any) => r.fileName === process.argv[2])
  console.log(e.path, e.server)
  const ps = await listDocumentPassages(id, BYLAWS_COLLECTION, e.path, 20000)
  console.log('chunks', ps.length, Object.keys(ps[0]!))
  for (const p of ps.slice(Number(process.argv[3] ?? 0), Number(process.argv[3] ?? 0) + 3)) console.log('#' + p.chunkIndex, p.text.length, JSON.stringify(p.text.slice(0, 500)))
}
main().catch((e) => { console.error(e); process.exit(1) })
