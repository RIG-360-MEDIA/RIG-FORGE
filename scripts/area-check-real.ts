// Real-data run of the area statement checker over the firm's indexed spreadsheets.
// Usage: node --env-file=.env.local --import tsx scripts/area-check-real.ts [pattern]
import { checkAreaStatement } from '@/lib/area/check'
import { joinPassages } from '@/lib/redline/diff'
import { COLLECTION, listDocumentPassages, listDocumentPaths } from '@/lib/rag/qdrant'

async function main() {
  const org = process.env.NAS_ORG_ID || 'trijya'
  const re = new RegExp(process.argv[2] ?? 'area statement|area calc|far', 'i')
  const paths = (await listDocumentPaths(org, COLLECTION)).filter((p) => /\.(xlsx?|csv|ods)$/i.test(p) && re.test(p))
  let files = 0, withChecks = 0, checks = 0, wrong = 0, unrec = 0
  const kinds: Record<string, [number, number]> = {}
  const examples: string[] = []
  for (const p of paths) {
    let text: string
    try { text = joinPassages((await listDocumentPassages(org, COLLECTION, p, 2000)).map((r) => r.text)) } catch { continue }
    files++
    const r = checkAreaStatement(text)
    if (r.checked) withChecks++
    checks += r.checked; wrong += r.wrong; unrec += r.unreconciled
    for (const c of r.sheets.flatMap((s) => s.checks)) {
      kinds[c.kind] ??= [0, 0]; kinds[c.kind][0]++; if (c.status === 'wrong') kinds[c.kind][1]++
      if (c.status === 'wrong' && examples.length < 25) examples.push(`${p.split('/').slice(-2).join('/').slice(0, 60)} | ${c.sheet} | ${c.kind} | ${c.label.slice(0, 60)} | stated ${c.stated} computed ${c.computed} | ${c.how.slice(0, 60)}`)
    }
  }
  console.log(JSON.stringify({ files, withChecks, checks, wrong, unreconciled: unrec, kinds }))
  for (const e of examples) console.log('WRONG', e)
}
main().catch((e) => { console.error(e); process.exit(1) })
