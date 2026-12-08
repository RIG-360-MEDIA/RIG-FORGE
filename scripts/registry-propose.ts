/**
 * Propose registry entries for every document in the bylaws index (plan
 * S1.4.2, gaps B1, B2). Writes RagDocument rows with reviewStatus 'proposed'
 * and a history row; never touches an approved or rejected row (a person's
 * decision wins). Prints counts only.
 *
 *   npx tsx scripts/registry-propose.ts [--env .env.local] [--org trijya] [--dry]
 *
 * Reads the index named by QDRANT_BYLAWS_COLLECTION in the env file and
 * writes to the database in that file. Run against the sandbox first.
 */
import fs from 'node:fs'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const envFile = opt('env', '.env.local')
const org = opt('org', 'trijya')
const dry = argv.includes('--dry')

for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}

async function main() {
  const { listDocuments, BYLAWS_COLLECTION } = await import('../lib/rag/qdrant')
  const { proposeRegistryEntry } = await import('../lib/registry/propose')
  const { prisma } = await import('../lib/db')
  const { runWithOrg } = await import('../lib/tenant-context')

  const docs = await runWithOrg(org, () => listDocuments(org, BYLAWS_COLLECTION))
  const counts = { documents: docs.length, created: 0, updated: 0, keptReviewed: 0 }
  const byState = new Map<string, number>()
  const byType = new Map<string, number>()
  const byStatus = new Map<string, number>()

  await runWithOrg(org, async () => {
    // One read of what exists, then bulk writes: one round trip per document
    // took over 10 minutes against the Tokyo database.
    const existing = new Map(
      (await prisma.ragDocument.findMany({ where: { organizationId: org, collection: 'bylaws' }, select: { id: true, server: true, path: true, reviewStatus: true } }))
        .map((r) => [`${r.server}\u0000${r.path}`, r]),
    )
    const creates: Array<Record<string, unknown>> = []
    for (const d of docs) {
      const p = proposeRegistryEntry(d.path, d.head)
      byState.set(p.jurisdictionState ?? '(national or unknown)', (byState.get(p.jurisdictionState ?? '(national or unknown)') ?? 0) + 1)
      byType.set(p.docType, (byType.get(p.docType) ?? 0) + 1)
      byStatus.set(p.status, (byStatus.get(p.status) ?? 0) + 1)
      if (dry) continue
      const data = {
        fileName: p.fileName, title: p.title, jurisdictionState: p.jurisdictionState, authority: p.authority,
        docType: p.docType, status: p.status, year: p.year, languages: p.languages, evidence: p.evidence,
      }
      const row = existing.get(`${d.server}\u0000${d.path}`)
      if (row && row.reviewStatus !== 'proposed') { counts.keptReviewed++; continue }
      if (row) {
        await prisma.ragDocument.update({ where: { id: row.id }, data: { ...data, version: { increment: 1 } } })
        counts.updated++
        continue
      }
      creates.push({ organizationId: org, collection: 'bylaws', server: d.server, path: d.path, ...data })
    }
    for (let i = 0; i < creates.length; i += 100) {
      const batch = creates.slice(i, i + 100)
      await prisma.ragDocument.createMany({ data: batch as never, skipDuplicates: true })
      const made = await prisma.ragDocument.findMany({
        where: { organizationId: org, collection: 'bylaws', path: { in: batch.map((b) => String(b.path)) } },
        select: { id: true, fileName: true, jurisdictionState: true, docType: true, status: true, year: true },
      })
      await prisma.ragDocumentHistory.createMany({
        data: made.map((m) => ({ organizationId: org, documentId: m.id, changedBy: 'proposer', change: m, reason: 'machine proposal' })) as never,
      })
      counts.created += batch.length
    }
  })

  const sorted = (m: Map<string, number>) => Object.fromEntries([...m].sort((a, b) => b[1] - a[1]))
  console.log(JSON.stringify({ dry, ...counts, byState: sorted(byState), byType: sorted(byType), byStatus: sorted(byStatus) }, null, 2))
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e instanceof Error ? e.message.slice(0, 300) : e); process.exit(1) })
