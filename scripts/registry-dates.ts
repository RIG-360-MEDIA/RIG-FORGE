/**
 * Real dates for every bylaws document in the registry (client brief step 1;
 * gap B7). Reads each document's title page (its first two passages) from
 * the bylaws index, finds its own notification / G.O. / gazette date
 * (lib/registry/dates.ts), and writes effectiveFrom, gazetteDate,
 * notificationNo, year and dateSource, with the evidence, to rows still in
 * review. A row a person approved or rejected is never changed. One history
 * row per change.
 *
 *   npx tsx scripts/registry-dates.ts [--env .env.local] [--org trijya] [--dry]
 *
 * Sandbox only: refuses a database URL that is not schema dev_perm.
 * Prints counts, never document text or credentials.
 */
import { loadEnvFile, requireSandboxUrl } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const org = opt('org', 'trijya')
const dry = argv.includes('--dry')
loadEnvFile(opt('env', '.env.local'))

async function main() {
  requireSandboxUrl(process.env.DATABASE_URL)
  const { scriptQdrant, titlePages } = await import('./lib/qdrant-script')
  const { documentDate } = await import('../lib/registry/dates')
  const { maskSensitive } = await import('../lib/privacy/sensitive')
  const { prisma } = await import('../lib/db')
  const { runWithOrg } = await import('../lib/tenant-context')
  const collection = process.env.QDRANT_BYLAWS_COLLECTION ?? ''
  const pages = await titlePages(scriptQdrant(), collection, org)

  const counts: Record<string, number> = { documents: 0, inRegistry: 0, notInRegistry: 0, keptReviewed: 0, unchanged: 0, updated: 0 }
  const bySource: Record<string, number> = {}
  await runWithOrg(org, async () => {
    const rows = await prisma.ragDocument.findMany({
      where: { organizationId: org, collection: 'bylaws' },
      select: { id: true, server: true, path: true, reviewStatus: true, effectiveFrom: true, gazetteDate: true, notificationNo: true, year: true, dateSource: true, evidence: true },
    })
    const byKey = new Map(rows.map((r) => [`${r.server}\u0000${r.path}`, r]))
    const updates: Array<{ id: string; ef: string | null; gz: string | null; nn: string | null; yr: number | null; ds: string | null; ev: string; change: Record<string, [unknown, unknown]> }> = []
    for (const [key, page] of pages) {
      counts.documents++
      const row = byKey.get(key)
      if (!row) { counts.notInRegistry++; continue }
      counts.inRegistry++
      const d = documentDate(page.path, maskSensitive(page.text).text)
      bySource[d.dateSource ?? '(none)'] = (bySource[d.dateSource ?? '(none)'] ?? 0) + 1
      if (row.reviewStatus !== 'proposed') { counts.keptReviewed++; continue }
      // A person's manual date is never overwritten by a machine one.
      if (row.dateSource === 'manual') { counts.keptReviewed++; continue }
      const iso = (x: Date | null) => (x ? x.toISOString().slice(0, 10) : null)
      const change: Record<string, [unknown, unknown]> = {}
      const cmp = (field: string, before: unknown, after: unknown) => { if (before !== after) change[field] = [before, after] }
      cmp('effectiveFrom', iso(row.effectiveFrom), d.effectiveFrom)
      cmp('gazetteDate', iso(row.gazetteDate), d.gazetteDate)
      cmp('notificationNo', row.notificationNo, d.notificationNo)
      cmp('year', row.year, d.year)
      cmp('dateSource', row.dateSource, d.dateSource)
      if (!Object.keys(change).length) { counts.unchanged++; continue }
      const evidence = {
        date: d.evidence,
        ...(d.findings.length ? { dateFindings: d.findings.slice(0, 8).map((f) => `${f.kind} ${f.date}: ${f.quote}`) } : {}),
      }
      updates.push({ id: row.id, ef: d.effectiveFrom, gz: d.gazetteDate, nn: d.notificationNo, yr: d.year, ds: d.dateSource, ev: JSON.stringify(evidence), change })
    }
    if (dry) { counts.wouldUpdate = updates.length; return }
    // Batched: one statement per 100 rows (one round trip per row took minutes against Tokyo).
    for (let i = 0; i < updates.length; i += 100) {
      const batch = updates.slice(i, i + 100)
      const values = batch.map((_, k) => `($${k * 7 + 1}, $${k * 7 + 2}::date, $${k * 7 + 3}::date, $${k * 7 + 4}, $${k * 7 + 5}::int, $${k * 7 + 6}, $${k * 7 + 7}::jsonb)`).join(', ')
      const params = batch.flatMap((u) => [u.id, u.ef, u.gz, u.nn, u.yr, u.ds, u.ev])
      const n = await prisma.$executeRawUnsafe(
        `UPDATE "RagDocument" AS d SET "effectiveFrom" = v.ef, "gazetteDate" = v.gz, "notificationNo" = v.nn, "year" = v.yr, "dateSource" = v.ds,
           "evidence" = coalesce(d."evidence", '{}'::jsonb) || v.ev, "version" = d."version" + 1, "updatedAt" = now()
         FROM (VALUES ${values}) AS v(id, ef, gz, nn, yr, ds, ev)
         WHERE d."id" = v.id AND d."reviewStatus" = 'proposed' AND d."organizationId" = $${batch.length * 7 + 1}`,
        ...params, org,
      )
      await prisma.ragDocumentHistory.createMany({
        data: batch.map((u) => ({ organizationId: org, documentId: u.id, changedBy: 'proposer', change: u.change as never, reason: 'document date from the title page or name (registry-dates)' })),
      })
      counts.updated += n
    }
  })
  console.log(JSON.stringify({ dry, collection, ...counts, bySource }, null, 2))
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e instanceof Error ? e.message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>').slice(0, 300) : e); process.exit(1) })
