// Real-data redline check: three registry pairs from the live index (sandbox registry). Usage: node --env-file=.env.local --import tsx scripts/redline-real-check.ts
import { prisma } from '@/lib/db'
import { runWithOrg } from '@/lib/tenant-context'
import { compactSame, redline } from '@/lib/redline/diff'
import { documentText, findDoc, familyOf, orderPair } from '@/lib/redline/source'

async function pair(label: string, where: object) {
  const docs = await prisma.ragDocument.findMany({ where, select: { id: true }, take: 10 })
  const first = await findDoc(docs[0].id)
  const fam = await familyOf(first!)
  const other = fam.find((d) => d.status !== first!.status || d.year !== first!.year) ?? fam[0]
  const [older, newer] = orderPair(first!, other)
  const t0 = Date.now()
  const [A, B] = await Promise.all([documentText(older), documentText(newer)])
  const t1 = Date.now()
  const r = redline(A.text, B.text)
  const t2 = Date.now()
  console.log(`\n== ${label}: ${older.fileName} (${older.status} ${older.year}) -> ${newer.fileName} (${newer.status} ${newer.year})`)
  console.log(`passages ${A.passages}/${B.passages}, chars ${A.text.length}/${B.text.length}, read ${t1 - t0} ms, diff ${t2 - t1} ms`)
  console.log('stats', JSON.stringify(r.stats), 'truncated', r.truncated, 'response KB', Math.round(JSON.stringify({ ...r, segments: compactSame(r.segments, 2, r.rewritten) }).length / 1024))
  for (const n of r.numbers.slice(0, 6)) console.log(`  NUM ${n.from.join(',')} -> ${n.to.join(',')} | ${n.context.slice(0, 140)}`)
  // Round-trip check on every changed segment.
  const bad = r.segments.filter((s) => s.kind === 'changed' && (s.parts.filter((p) => p.op !== 'ins').map((p) => p.text).join('') !== s.before || s.parts.filter((p) => p.op !== 'del').map((p) => p.text).join('') !== s.after)).length
  console.log('changed segments that do not rebuild exactly:', bad)
}
runWithOrg('trijya', async () => {
  await pair('Dehradun master plan draft vs notified', { familyId: { startsWith: 'fam-ddun-road-widt' }, status: 'draft' })
  await pair('Gujarat GDCR 2006 vs 2016', { familyId: { startsWith: 'fam-guj-gdcr' }, status: 'superseded' })
  await pair('Same doc twice (HP)', { familyId: { startsWith: 'fam-hp-hpshuda-bbl' } })
}).catch((e) => { console.error('FAILED', e.message); process.exit(1) }).finally(() => prisma.$disconnect())
