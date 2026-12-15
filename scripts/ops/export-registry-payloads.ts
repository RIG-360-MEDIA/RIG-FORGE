/**
 * Registry export for the versioned collection builder (plan ST1.02.03).
 *
 * Writes one JSON object per bylaws document: server, path and the registry
 * payload fields (lib/registry/payload.ts registryPayloads, the same code the
 * payload sync uses, so the two can never disagree) plus
 * jurisdictionStateVerified (lib/registry/state-verification.ts). The
 * builder (scripts/ops/build-hybrid-collection.py) joins it by server and
 * path. READ ONLY: reads the registry (use the read-only database role) and
 * counts passages in the source collection; writes only the output file.
 *
 *   npx tsx scripts/ops/export-registry-payloads.ts --out registry-payloads.json
 *        [--collection trijya_bylaws_e5] [--env .env.local] [--org trijya] [--include-proposed]
 *
 * Approved rows only by default (invariant I-5); --include-proposed adds
 * machine proposals, for dev_ builds only.
 */
import { writeFileSync } from 'fs'

import { loadEnvFile } from '../lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const org = opt('org', 'trijya')
const collection = opt('collection', 'trijya_bylaws_e5')
const out = opt('out', '')
const includeProposed = argv.includes('--include-proposed')
loadEnvFile(opt('env', '.env.local'))

async function main() {
  if (!out) throw new Error('--out <file> is required')
  if (includeProposed && !collection.startsWith('dev_')) throw new Error('refusing: --include-proposed is for dev_ builds only')
  const { scriptQdrant } = await import('../lib/qdrant-script')
  const { registryPayloads } = await import('../../lib/registry/payload')
  const { stateTagVerified } = await import('../../lib/registry/state-verification')
  const { prisma } = await import('../../lib/db')
  const { runWithOrg } = await import('../../lib/tenant-context')
  const client = scriptQdrant()

  const rows = await runWithOrg(org, () => prisma.ragDocument.findMany({
    where: { organizationId: org, collection: 'bylaws', reviewStatus: includeProposed ? { in: ['approved', 'proposed'] } : 'approved' },
    select: { id: true, server: true, path: true, fileName: true, status: true, familyId: true, supersedesId: true, amendsId: true, effectiveFrom: true, year: true, dateSource: true, reviewStatus: true, evidence: true, jurisdictionState: true, jurisdictionCity: true, docType: true },
  }))
  const history = await runWithOrg(org, () => prisma.ragDocumentHistory.findMany({
    where: { organizationId: org, documentId: { in: rows.map((r) => r.id) } },
    select: { documentId: true, changedBy: true, reason: true, change: true },
  }))
  const historyOf = new Map<string, typeof history>()
  for (const h of history) historyOf.set(h.documentId, [...(historyOf.get(h.documentId) ?? []), h])

  const ids = new Set(rows.map((r) => r.id))
  const counted = []
  for (const r of rows) {
    const n = await client.count(collection, { filter: { must: [
      { key: 'organizationId', match: { value: org } }, { key: 'server', match: { value: r.server } }, { key: 'path', match: { value: r.path } },
    ] }, exact: true }).then((c) => c.count)
    const d = (r.evidence as { review?: { duplicateOf?: unknown } } | null)?.review?.duplicateOf
    counted.push({
      ...r,
      duplicateOfPath: typeof d === 'string' && ids.has(rows.find((x) => x.path === d)?.id ?? '') ? d : null,
      supersedesId: r.supersedesId && ids.has(r.supersedesId) ? r.supersedesId : null,
      amendsId: r.amendsId && ids.has(r.amendsId) ? r.amendsId : null,
      indexedPassages: n,
    })
  }
  const payloads = registryPayloads(counted)
  const rowsOut = counted.map((r) => ({
    server: r.server,
    path: r.path,
    ...payloads.get(r.id),
    jurisdictionStateVerified: stateTagVerified({ jurisdictionState: r.jurisdictionState, reviewStatus: r.reviewStatus, evidence: r.evidence, history: historyOf.get(r.id) ?? [] }),
  }))
  writeFileSync(out, JSON.stringify(rowsOut, null, 1))
  const verified = rowsOut.filter((r) => r.jurisdictionStateVerified).length
  console.log(JSON.stringify({ collection, includeProposed, documents: rowsOut.length, stateTagged: rowsOut.filter((r) => r.jurisdictionState).length, stateVerified: verified, out }, null, 2))
  await prisma.$disconnect()
}

main().catch((e) => {
  console.error((e as Error).message)
  process.exit(1)
})
