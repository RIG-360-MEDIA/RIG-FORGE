// Positive control on real data: plant one error per checked number in the firm's real
// area statements and count how many the checker catches.
// Usage: node --env-file=.env.local --import tsx scripts/area-check-mutate.ts
import { checkAreaStatement, type AreaCheck } from '@/lib/area/check'
import { joinPassages } from '@/lib/redline/diff'
import { COLLECTION, listDocumentPassages, listDocumentPaths } from '@/lib/rag/qdrant'

async function main() {
  const org = process.env.NAS_ORG_ID || 'trijya'
  const paths = (await listDocumentPaths(org, COLLECTION)).filter((p) => /\.(xlsx?|csv|ods)$/i.test(p) && /area statement/i.test(p))
  const byKind: Record<string, [number, number]> = {}
  for (const p of paths) {
    let text: string
    try { text = joinPassages((await listDocumentPassages(org, COLLECTION, p, 2000)).map((r) => r.text)) } catch { continue }
    const base = checkAreaStatement(text)
    const targets = base.sheets.flatMap((s) => s.checks).filter((c) => c.status === 'ok' && c.kind !== 'column_total').slice(0, 6)
    for (const t of targets) {
      // Change the stated number by 7% wherever it appears as a whole cell.
      const s = String(t.stated)
      const changed = String(Math.round(t.stated * 1.07 * 1000) / 1000)
      const mutated = text.split('\n').map((line) => line.split(',').map((c) => (c.trim() === s ? changed : c)).join(',')).join('\n')
      if (mutated === text) continue
      const after = checkAreaStatement(mutated).sheets.flatMap((x) => x.checks)
      const caught = after.some((c: AreaCheck) => c.status === 'wrong' && c.kind === t.kind && c.label === t.label)
      byKind[t.kind] ??= [0, 0]; byKind[t.kind][0]++; if (caught) byKind[t.kind][1]++
    }
  }
  console.log('planted / caught by kind:', JSON.stringify(byKind))
}
main().catch((e) => { console.error(e); process.exit(1) })
