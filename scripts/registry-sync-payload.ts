/**
 * Copy registry fields into the Qdrant payloads of a bylaws collection (plan
 * S1.4.4; client brief step 3): docId, familyId, status, effectiveFrom,
 * year, dateSource, superseded (+ by what), amendedByNames, latestInFamily,
 * registryReview (lib/registry/payload.ts). Payload only: no re-embedding.
 * Creates payload indexes on the fields search filters by. Run again after
 * a document is re-indexed (re-indexing rewrites its payload).
 *
 *   npx tsx scripts/registry-sync-payload.ts [--collection dev_trijya_bylaws_e5] [--env .env.local]
 *        [--org trijya] [--include-proposed] [--via-upsert] [--dry]
 *
 * Writes only to dev_ collections. A live collection is refused unless
 * --owner-approved-live is given: production sync is a separate step the
 * owner approves, and then only APPROVED registry rows are copied
 * (invariant I-5). --include-proposed (machine proposals too) is for dev
 * collections only, to exercise the search before rows are reviewed.
 * Reads the registry from the database in the env file (read-only).
 */
import type { QdrantClient } from '@qdrant/js-client-rest'

import { loadEnvFile, requireDevCollection } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const org = opt('org', 'trijya')
const dry = argv.includes('--dry')
const includeProposed = argv.includes('--include-proposed')
const ownerApprovedLive = argv.includes('--owner-approved-live')
loadEnvFile(opt('env', '.env.local'))
function chosenCollection(): string {
  try {
    const c = requireDevCollection(opt('collection', 'dev_trijya_bylaws_e5'), ownerApprovedLive)
    if (includeProposed && !c.startsWith('dev_')) throw new Error('refusing: --include-proposed is for dev_ collections only; a live collection gets approved rows only')
    return c
  } catch (e) {
    console.error((e as Error).message)
    process.exit(1)
  }
}
const collection = chosenCollection()
const viaUpsert = argv.includes('--via-upsert')
if (viaUpsert && !collection.startsWith('dev_')) {
  console.error('refusing: --via-upsert rewrites points and is for dev_ collections only')
  process.exit(1)
}

async function main() {
  const { scriptQdrant } = await import('./lib/qdrant-script')
  const { registryPayloads, REGISTRY_PAYLOAD_INDEXES } = await import('../lib/registry/payload')
  const { prisma } = await import('../lib/db')
  const { runWithOrg } = await import('../lib/tenant-context')
  const client = scriptQdrant()

  const rows = await runWithOrg(org, () => prisma.ragDocument.findMany({
    where: { organizationId: org, collection: 'bylaws', reviewStatus: includeProposed ? { in: ['approved', 'proposed'] } : 'approved' },
    select: { id: true, server: true, path: true, fileName: true, status: true, familyId: true, supersedesId: true, amendsId: true, effectiveFrom: true, year: true, dateSource: true, reviewStatus: true },
  }))
  // Family links to rows that are not copied (e.g. proposed rows on a live
  // collection) are dropped, so nothing is superseded by an unapproved row.
  const ids = new Set(rows.map((r) => r.id))
  const usable = rows.map((r) => ({
    ...r,
    supersedesId: r.supersedesId && ids.has(r.supersedesId) ? r.supersedesId : null,
    amendsId: r.amendsId && ids.has(r.amendsId) ? r.amendsId : null,
  }))
  const payloads = registryPayloads(usable)
  const counts = { collection, includeProposed, rows: rows.length, superseded: 0, written: 0, failed: 0 }
  for (const p of payloads.values()) if (p.superseded) counts.superseded++
  if (dry) {
    console.log(JSON.stringify({ dry, ...counts }, null, 2))
    await prisma.$disconnect()
    return
  }
  for (const [field, schema] of Object.entries(REGISTRY_PAYLOAD_INDEXES)) {
    await client.createPayloadIndex(collection, { field_name: field, field_schema: schema, wait: true }).catch((e) => console.warn(`index ${field}:`, (e as Error).message.slice(0, 120)))
  }
  for (const r of usable) {
    try {
      if (viaUpsert) {
        counts.written += await rewriteByUpsert(client, r, payloads.get(r.id) as unknown as Record<string, unknown>) ? 1 : 0
        continue
      }
      await client.setPayload(collection, {
        payload: payloads.get(r.id) as unknown as Record<string, unknown>,
        filter: { must: [
          { key: 'organizationId', match: { value: org } },
          { key: 'server', match: { value: r.server } },
          { key: 'path', match: { value: r.path } },
        ] },
        wait: true,
      })
      counts.written++
    } catch (e) {
      counts.failed++
      console.warn('payload not written for one document:', (e as Error).message.slice(0, 120))
    }
  }
  // Check: every document's first passage now carries docId.
  const missing = await client.count(collection, {
    filter: { must: [{ key: 'organizationId', match: { value: org } }, { key: 'chunkIndex', match: { value: 0 } }], must_not: [{ is_empty: { key: 'docId' } }] },
    exact: true,
  }).then((c) => c.count).catch(() => -1)
  console.log(JSON.stringify({ dry, ...counts, documentsWithDocId: missing }, null, 2))
  await prisma.$disconnect()
}

/**
 * --via-upsert (dev_ collections only): the connector's Qdrant proxy (gap A10)
 * allows upserts but not set_payload, so each point of the document is read
 * with its vector and written back unchanged except for the registry fields.
 * Same vectors, same ids: no re-embedding.
 */
async function rewriteByUpsert(client: QdrantClient, r: { server: string; path: string }, fields: Record<string, unknown>): Promise<boolean> {
  let offset: string | number | undefined
  let any = false
  for (let page = 0; page < 200; page++) {
    const res = await client.scroll(collection, {
      filter: { must: [
        { key: 'organizationId', match: { value: org } },
        { key: 'server', match: { value: r.server } },
        { key: 'path', match: { value: r.path } },
        // First passage only: search reads a document's registry fields from
        // it (lib/rag/versions.ts), and all 93k passages with their vectors
        // (~1 GB each way) are too much for the connector link.
        { key: 'chunkIndex', match: { value: 0 } },
      ] },
      with_payload: true, with_vector: true, limit: 128,
      ...(offset !== undefined ? { offset } : {}),
    })
    const points = res.points.filter((p) => Array.isArray(p.vector))
    if (points.length) {
      await client.upsert(collection, {
        wait: true,
        points: points.map((p) => ({ id: p.id, vector: p.vector as number[], payload: { ...(p.payload ?? {}), ...fields } })),
      })
      any = true
    }
    const next = res.next_page_offset
    if (next === null || next === undefined || typeof next === 'object') break
    offset = next
  }
  return any
}

main().catch((e) => { console.error(e instanceof Error ? e.message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>').slice(0, 300) : e); process.exit(1) })
