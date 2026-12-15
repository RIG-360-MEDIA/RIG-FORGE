/**
 * Copy registry fields into the Qdrant payloads of a bylaws collection (plan
 * S1.4.4; client brief step 3): docId, familyId, status, effectiveFrom,
 * year, dateSource, superseded (+ by what), amendedByNames, latestInFamily,
 * registryReview (lib/registry/payload.ts). Payload only: no re-embedding.
 * Creates payload indexes on the fields search filters by. Run again after
 * a document is re-indexed (re-indexing rewrites its payload).
 *
 *   npx tsx scripts/registry-sync-payload.ts [--collection dev_trijya_bylaws_e5] [--env .env.local]
 *        [--org trijya] [--include-proposed] [--via-upsert] [--dry] [--verify] [--rollback]
 *
 * --verify writes nothing: it reads each document's first passage and counts
 * the documents whose registry fields differ from what a sync would write.
 * --rollback sets the registry fields to null on every document of the org
 * (search then behaves as before the sync: lib/rag/versions.ts steps aside).
 * Each document is written with up to 3 tries; a document still failing is
 * named and the run exits 1.
 *
 * Writes only to dev_ collections. A live collection is refused unless
 * --owner-approved-live is given: production sync is a separate step the
 * owner approves, and then only APPROVED registry rows are copied
 * (invariant I-5). --include-proposed (machine proposals too) is for dev
 * collections only, to exercise the search before rows are reviewed.
 * Reads the registry from the database in the env file (read-only).
 *
 * FORGE_INGEST_PROJECTION=1 (plan P2 S2.04 one writer, S2.06/S2.07): the
 * payload written is the projection's document part (lib/registry/projection.ts
 * documentPayload, via lib/registry/projection-writer.ts syncPayloads), with
 * the v2 keys and indexes; a collapsed point (one point per distinct text)
 * keeps its docIds/states/isModelCopy/adoptedBy/copyClusterId. Off: the v1
 * registry payload, as before.
 */
import type { QdrantClient } from '@qdrant/js-client-rest'

import { loadEnvFile, requireDevCollection } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const org = opt('org', 'trijya')
const dry = argv.includes('--dry')
const includeProposed = argv.includes('--include-proposed')
const ownerApprovedLive = argv.includes('--owner-approved-live')
const verifyOnly = argv.includes('--verify')
const rollback = argv.includes('--rollback')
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
  const { registryPayloads, REGISTRY_PAYLOAD_INDEXES, REGISTRY_PAYLOAD_KEYS } = await import('../lib/registry/payload')
  const { prisma } = await import('../lib/db')
  const { runWithOrg } = await import('../lib/tenant-context')
  const client = scriptQdrant()
  const { projectionWriterEnabled } = await import('../lib/registry/projection-writer')
  if (projectionWriterEnabled()) {
    await syncProjected(client)
    return
  }

  const rows = await runWithOrg(org, () => prisma.ragDocument.findMany({
    where: { organizationId: org, collection: 'bylaws', reviewStatus: includeProposed ? { in: ['approved', 'proposed'] } : 'approved' },
    select: { id: true, server: true, path: true, fileName: true, status: true, familyId: true, supersedesId: true, amendsId: true, effectiveFrom: true, year: true, dateSource: true, reviewStatus: true, evidence: true, jurisdictionState: true, jurisdictionCity: true, docType: true },
  }))
  if (rollback) {
    if (dry) { console.log(JSON.stringify({ dry, rollback, collection, keys: REGISTRY_PAYLOAD_KEYS }, null, 2)); await prisma.$disconnect(); return }
    // Every key set to null, org-wide, in one call: versionIndexFrom skips documents without a docId.
    await withRetry(() => client.setPayload(collection, {
      payload: Object.fromEntries(REGISTRY_PAYLOAD_KEYS.map((k) => [k, null])),
      filter: { must: [{ key: 'organizationId', match: { value: org } }] },
      wait: true,
    }))
    const left = await client.count(collection, { filter: { must: [{ key: 'organizationId', match: { value: org } }], must_not: [{ is_empty: { key: 'docId' } }] }, exact: true }).then((c) => c.count)
    console.log(JSON.stringify({ rollback, collection, passagesStillWithDocId: left }, null, 2))
    await prisma.$disconnect()
    process.exit(left === 0 ? 0 : 1)
  }
  // Family links to rows that are not copied (e.g. proposed rows on a live
  // collection) are dropped, so nothing is superseded by an unapproved row.
  const ids = new Set(rows.map((r) => r.id))
  const usable = rows.map(({ evidence, ...r }) => ({
    ...r,
    // Same-content copy (registry review), so amendments and search treat the copies as one document.
    duplicateOfPath: (() => {
      const d = (evidence as { review?: { duplicateOf?: unknown } } | null)?.review?.duplicateOf
      return typeof d === 'string' && ids.has(rows.find((x) => x.path === d)?.id ?? '') ? d : null
    })(),
    supersedesId: r.supersedesId && ids.has(r.supersedesId) ? r.supersedesId : null,
    amendsId: r.amendsId && ids.has(r.amendsId) ? r.amendsId : null,
  }))
  // Passages per document: of same-content copies, the one indexed in full stands for the others.
  const counted = []
  for (const r of usable) {
    const n = await withRetry(() => client.count(collection, { filter: { must: [
      { key: 'organizationId', match: { value: org } }, { key: 'server', match: { value: r.server } }, { key: 'path', match: { value: r.path } },
    ] }, exact: true })).then((c) => c.count)
    counted.push({ ...r, indexedPassages: n })
  }
  const payloads = registryPayloads(counted)
  const notIndexed = counted.filter((r) => r.indexedPassages === 0).map((r) => r.fileName)
  const counts = { collection, includeProposed, rows: rows.length, notIndexed: notIndexed.length, superseded: 0, copies: 0, written: 0, failed: 0 }
  for (const p of payloads.values()) { if (p.superseded) counts.superseded++; if (p.copyOf) counts.copies++ }
  if (verifyOnly) {
    const differs: string[] = []
    for (const r of usable) {
      const want = payloads.get(r.id) as unknown as Record<string, unknown>
      const got = await withRetry(() => client.scroll(collection, {
        filter: { must: [
          { key: 'organizationId', match: { value: org } }, { key: 'server', match: { value: r.server } },
          { key: 'path', match: { value: r.path } }, { key: 'chunkIndex', match: { value: 0 } },
        ] },
        with_payload: REGISTRY_PAYLOAD_KEYS as string[], with_vector: false, limit: 1,
      }))
      const have = (got.points[0]?.payload ?? null) as Record<string, unknown> | null
      if (!have || REGISTRY_PAYLOAD_KEYS.some((k) => JSON.stringify(have[k] ?? null) !== JSON.stringify(want[k] ?? null))) differs.push(r.fileName)
    }
    console.log(JSON.stringify({ verify: true, ...counts, matching: usable.length - differs.length, differing: differs.length, differs: differs.slice(0, 20) }, null, 2))
    await prisma.$disconnect()
    process.exit(differs.length ? 1 : 0)
  }
  if (dry) {
    console.log(JSON.stringify({ dry, ...counts }, null, 2))
    await prisma.$disconnect()
    return
  }
  for (const [field, schema] of Object.entries(REGISTRY_PAYLOAD_INDEXES)) {
    await client.createPayloadIndex(collection, { field_name: field, field_schema: schema, wait: true }).catch((e) => console.warn(`index ${field}:`, (e as Error).message.slice(0, 120)))
  }
  const failedNames: string[] = []
  for (const r of usable) {
    try {
      if (viaUpsert) {
        counts.written += await withRetry(() => rewriteByUpsert(client, r, payloads.get(r.id) as unknown as Record<string, unknown>)) ? 1 : 0
        continue
      }
      await withRetry(() => client.setPayload(collection, {
        payload: payloads.get(r.id) as unknown as Record<string, unknown>,
        filter: { must: [
          { key: 'organizationId', match: { value: org } },
          { key: 'server', match: { value: r.server } },
          { key: 'path', match: { value: r.path } },
        ] },
        wait: true,
      }))
      counts.written++
    } catch (e) {
      counts.failed++
      failedNames.push(r.fileName)
      console.warn(`payload not written for ${r.fileName}:`, (e as Error).message.slice(0, 120))
    }
  }
  // Check: every document's first passage now carries docId.
  const missing = await client.count(collection, {
    filter: { must: [{ key: 'organizationId', match: { value: org } }, { key: 'chunkIndex', match: { value: 0 } }], must_not: [{ is_empty: { key: 'docId' } }] },
    exact: true,
  }).then((c) => c.count).catch(() => -1)
  console.log(JSON.stringify({ dry, ...counts, documentsWithDocId: missing, failedNames }, null, 2))
  await prisma.$disconnect()
  if (counts.failed) process.exit(1)
}

/**
 * FORGE_INGEST_PROJECTION=1: the projection is the one writer. Same filters,
 * guards and checks as the v1 path; the payload is syncPayloads()' (the
 * projection's document part). Points of a document are written by path;
 * collapsed points (docIds >= 2) only get the document fields, never a copy
 * list from one document.
 */
async function syncProjected(client: QdrantClient) {
  const { syncPayloads, COLLAPSED_ONLY_KEYS } = await import('../lib/registry/projection-writer')
  const { DOCUMENT_KEYS } = await import('../lib/registry/projection')
  const { BUILD_PAYLOAD_INDEXES } = await import('../lib/registry/collection-build')
  const { loadRegistryRowsV2 } = await import('../lib/registry/projection-store')
  const { prisma } = await import('../lib/db')
  const { runWithOrg } = await import('../lib/tenant-context')
  const rows = await runWithOrg(org, () => loadRegistryRowsV2(prisma as unknown as Parameters<typeof loadRegistryRowsV2>[0], org, 'bylaws', !includeProposed))
  const counted = []
  for (const r of rows) {
    const n = await withRetry(() => client.count(collection, { filter: { must: [
      { key: 'organizationId', match: { value: org } }, { key: 'server', match: { value: r.server } }, { key: 'path', match: { value: r.path } },
    ] }, exact: true })).then((c) => c.count)
    counted.push({ ...r, indexedPassages: n })
  }
  const payloads = syncPayloads(counted)
  const docFilter = (r: { server: string; path: string }) => [
    { key: 'organizationId', match: { value: org } }, { key: 'server', match: { value: r.server } }, { key: 'path', match: { value: r.path } },
  ]
  const collapsed = { key: 'docIds', values_count: { gte: 2 } }
  const counts = { collection, projection: true, includeProposed, rows: rows.length, notIndexed: counted.filter((r) => r.indexedPassages === 0).length, written: 0, failed: 0 }
  if (verifyOnly) {
    const differs: string[] = []
    for (const r of counted) {
      const want = payloads.get(r.id)!.full
      const got = await withRetry(() => client.scroll(collection, {
        filter: { must: [...docFilter(r), { key: 'chunkIndex', match: { value: 0 } }], must_not: [collapsed] },
        with_payload: [...DOCUMENT_KEYS], with_vector: false, limit: 1,
      }))
      const have = (got.points[0]?.payload ?? null) as Record<string, unknown> | null
      if (have && DOCUMENT_KEYS.some((k) => JSON.stringify(have[k] ?? null) !== JSON.stringify(want[k] ?? null))) differs.push(r.fileName)
    }
    console.log(JSON.stringify({ verify: true, ...counts, differing: differs.length, differs: differs.slice(0, 20) }, null, 2))
    await prisma.$disconnect()
    process.exit(differs.length ? 1 : 0)
  }
  if (dry || rollback) {
    console.log(JSON.stringify({ dry, ...counts, ...(rollback ? { rollback: 'not offered with the projection: rebuild or alias back (scripts/ops/alias-swap.mjs --back)' } : {}) }, null, 2))
    await prisma.$disconnect()
    if (rollback) process.exit(1)
    return
  }
  if (viaUpsert) {
    console.error('refusing: --via-upsert is not offered with the projection')
    process.exit(1)
  }
  for (const [field, schema] of Object.entries(BUILD_PAYLOAD_INDEXES)) {
    await client.createPayloadIndex(collection, { field_name: field, field_schema: schema, wait: true }).catch((e) => console.warn(`index ${field}:`, (e as Error).message.slice(0, 120)))
  }
  const failedNames: string[] = []
  for (const r of counted) {
    const p = payloads.get(r.id)!
    try {
      await withRetry(() => client.setPayload(collection, { payload: p.full, filter: { must: docFilter(r), must_not: [collapsed] }, wait: true }))
      await withRetry(() => client.setPayload(collection, { payload: p.collapsed, filter: { must: [...docFilter(r), collapsed] }, wait: true }))
      counts.written++
    } catch (e) {
      counts.failed++
      failedNames.push(r.fileName)
      console.warn(`payload not written for ${r.fileName}:`, (e as Error).message.slice(0, 120))
    }
  }
  console.log(JSON.stringify({ ...counts, collapsedKeysKept: COLLAPSED_ONLY_KEYS, failedNames }, null, 2))
  await prisma.$disconnect()
  if (counts.failed) process.exit(1)
}

/** Up to 3 tries with a growing pause: the connector link drops a request now and then ("fetch failed"). */
async function withRetry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (e) {
      if (i >= tries) throw e
      await new Promise((res) => setTimeout(res, 1000 * i * i))
    }
  }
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
