/**
 * Propose version families and supersession links for the bylaws documents
 * in the registry (client brief step 2; gap B7; lib/registry/families.ts).
 * Writes familyId, supersedesId, amendsId, the proposed status (superseded /
 * amended) and the evidence to rows still in review; never approves, never
 * changes a row a person approved or rejected (their links count as given).
 * One history row per change.
 *
 *   npx tsx scripts/registry-families.ts [--env .env.local] [--org trijya] [--dry]
 *
 * Sandbox only: refuses a database URL that is not schema dev_perm.
 * Prints counts and the proposed families (file names), never credentials.
 */
import { loadEnvFile, requireSandboxUrl } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const org = opt('org', 'trijya')
const dry = argv.includes('--dry')
loadEnvFile(opt('env', '.env.local'))

async function main() {
  requireSandboxUrl(process.env.DATABASE_URL)
  const { proposeFamilies } = await import('../lib/registry/families')
  const { prisma } = await import('../lib/db')
  const { runWithOrg } = await import('../lib/tenant-context')

  await runWithOrg(org, async () => {
    const rows = await prisma.ragDocument.findMany({
      where: { organizationId: org, collection: 'bylaws', reviewStatus: { not: 'rejected' } },
      select: {
        id: true, server: true, path: true, fileName: true, jurisdictionState: true, authority: true, docType: true, status: true,
        effectiveFrom: true, year: true, dateSource: true, familyId: true, supersedesId: true, amendsId: true, reviewStatus: true, evidence: true, title: true,
      },
    })
    // Title pages (what an amendment says it amends), from the bylaws index.
    const { scriptQdrant, titlePages } = await import('./lib/qdrant-script')
    const { maskSensitive } = await import('../lib/privacy/sensitive')
    const pages = await titlePages(scriptQdrant(), process.env.QDRANT_BYLAWS_COLLECTION ?? '', org, 1).catch((e) => {
      console.warn('title pages not read; file names only:', (e as Error).message.slice(0, 120))
      return new Map<string, { text: string }>()
    })
    // A re-run starts from the status before any family proposal, so a link
    // that no longer holds does not leave its "superseded" behind.
    const baseStatus = (r: (typeof rows)[number]) =>
      ((r.evidence as Record<string, unknown> | null)?.statusBeforeFamily as string | undefined) ?? r.status
    const { families, links } = proposeFamilies(rows.map((r) => ({
      id: r.id, path: r.path, fileName: r.fileName, jurisdictionState: r.jurisdictionState, authority: r.authority, docType: r.docType,
      status: baseStatus(r), effectiveFrom: r.effectiveFrom ? r.effectiveFrom.toISOString().slice(0, 10) : null, year: r.year, dateSource: r.dateSource,
      head: maskSensitive((pages.get(`${r.server}\u0000${r.path}`)?.text ?? r.title ?? '').slice(0, 1500)).text,
    })))
    // Rows a previous run linked that are in no family now: their links are cleared.
    const linkedNow = new Set(links.map((l) => l.id))
    for (const r of rows) {
      if (!linkedNow.has(r.id) && (r.familyId || r.supersedesId || r.amendsId) && r.reviewStatus === 'proposed') {
        links.push({ id: r.id, familyId: null, supersedesId: null, amendsId: null, status: baseStatus(r) as never, evidence: '' })
      }
    }
    const byId = new Map(rows.map((r) => [r.id, r]))
    const counts = { documents: rows.length, families: families.length, linked: 0, superseded: 0, amended: 0, keptReviewed: 0, unchanged: 0, updated: 0 }
    const updates: Array<{ id: string; fam: string | null; sup: string | null; amd: string | null; st: string; ev: string; change: Record<string, [unknown, unknown]> }> = []
    for (const l of links) {
      const r = byId.get(l.id)!
      if (l.familyId) counts.linked++
      if (l.status === 'superseded' && r.status !== 'superseded') counts.superseded++
      if (l.status === 'amended' && r.status !== 'amended') counts.amended++
      if (r.reviewStatus !== 'proposed') { counts.keptReviewed++; continue }
      const change: Record<string, [unknown, unknown]> = {}
      const cmp = (f: string, a: unknown, b: unknown) => { if (a !== b) change[f] = [a, b] }
      cmp('familyId', r.familyId, l.familyId)
      cmp('supersedesId', r.supersedesId, l.supersedesId)
      cmp('amendsId', r.amendsId, l.amendsId)
      cmp('status', r.status, l.status)
      const ev = (r.evidence as Record<string, unknown> | null)?.family
      if (!Object.keys(change).length && ev === l.evidence) { counts.unchanged++; continue }
      updates.push({ id: l.id, fam: l.familyId, sup: l.supersedesId, amd: l.amendsId, st: l.status, ev: JSON.stringify({ family: l.evidence, statusBeforeFamily: baseStatus(r) }), change })
    }
    if (dry && process.env.SHOW_CHANGES) for (const u of updates) console.log(JSON.stringify(u.change))
    if (!dry) {
      for (let i = 0; i < updates.length; i += 100) {
        const batch = updates.slice(i, i + 100)
        const values = batch.map((_, k) => `($${k * 6 + 1}, $${k * 6 + 2}, $${k * 6 + 3}, $${k * 6 + 4}, $${k * 6 + 5}, $${k * 6 + 6}::jsonb)`).join(', ')
        const n = await prisma.$executeRawUnsafe(
          `UPDATE "RagDocument" AS d SET "familyId" = v.fam, "supersedesId" = v.sup, "amendsId" = v.amd, "status" = v.st,
             "evidence" = coalesce(d."evidence", '{}'::jsonb) || v.ev, "version" = d."version" + 1, "updatedAt" = now()
           FROM (VALUES ${values}) AS v(id, fam, sup, amd, st, ev)
           WHERE d."id" = v.id AND d."reviewStatus" = 'proposed' AND d."organizationId" = $${batch.length * 6 + 1}`,
          ...batch.flatMap((u) => [u.id, u.fam, u.sup, u.amd, u.st, u.ev]), org,
        )
        await prisma.ragDocumentHistory.createMany({
          data: batch.map((u) => ({ organizationId: org, documentId: u.id, changedBy: 'proposer', change: u.change as never, reason: 'version family proposal (registry-families)' })),
        })
        counts.updated += n
      }
    }
    const name = (id: string) => byId.get(id)?.fileName ?? id
    console.log(JSON.stringify({ dry, ...counts, wouldUpdate: dry ? updates.length : undefined }, null, 2))
    console.log('\nProposed families (newest edition first; + amendments):')
    for (const f of families) {
      const st = byId.get(f.editions[0]!)?.jurisdictionState ?? 'national'
      console.log(`- [${st}] ${f.editions.map(name).join(' > ')}${f.amendments.length ? `  + ${f.amendments.map(name).join(', ')}` : ''}`)
    }
  })
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e instanceof Error ? e.message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>').slice(0, 300) : e); process.exit(1) })
