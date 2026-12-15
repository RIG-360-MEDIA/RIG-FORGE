/**
 * Build a versioned bylaws candidate (plan P2 S2.07, ST2.06.05; gap E8, F1,
 * F3) from a struct v2 ingest collection whose payloads came from the
 * projection (services/ingest, FORGE_STRUCT_V2=1 + FORGE_INGEST_PROJECTION=1):
 *
 *   npx tsx scripts/registry-build-collection.ts --from <struct2 ingest collection> --to bylaws__e5__struct2__<yyyymmdd>
 *        [--env .env.local] [--org trijya] [--report <file.json>] [--lock-file <file>] [--dry]
 *
 * 1. refuses unless --to is a candidate name, does not exist yet and is no
 *    alias (the live alias moves only through scripts/ops/alias-swap.mjs);
 * 2. takes the build lock (--lock-file or FORGE_REINDEX_LOCK) for the run, so
 *    alias-swap refuses a forward swap meanwhile; released at the end;
 * 3. creates --to with the source's vector settings and EVERY payload index
 *    (BUILD_PAYLOAD_INDEXES) before any point;
 * 4. reads every source payload, recomputes nothing but the copy collapse
 *    (lib/registry/collection-build.ts planBuild: one point per distinct
 *    text, collapseCopies); a point without docId fails the build (TH-13(a));
 * 5. copies the kept points with their vectors (dense and sparse) and the
 *    collapsed payloads; checks the count; takes a snapshot of --to;
 * 6. writes the build report (points, documents, docId coverage, by kind).
 * Never writes to --from. On a failure --to is left for inspection, never aliased.
 */
import fs from 'node:fs'

import { loadEnvFile } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const from = opt('from', '')
const to = opt('to', '')
const org = opt('org', 'trijya')
const dry = argv.includes('--dry')
loadEnvFile(opt('env', '.env.local'))
const lockFile = opt('lock-file', process.env.FORGE_REINDEX_LOCK ?? '')

async function main(): Promise<number> {
  const { checkCandidateName, planBuild, BUILD_PAYLOAD_INDEXES } = await import('../lib/registry/collection-build')
  const { projectionDocs } = await import('../lib/registry/projection')
  const { loadRegistryRowsV2 } = await import('../lib/registry/projection-store')
  const { scriptQdrant } = await import('./lib/qdrant-script')
  const { PrismaClient } = await import('@prisma/client')
  if (!from || !to) throw new Error('usage: registry-build-collection.ts --from <collection> --to <candidate>')
  checkCandidateName(to)
  const client = scriptQdrant()
  const exists = await client.collectionExists(to).then((r) => r.exists)
  if (exists) throw new Error(`refusing: ${to} exists; a candidate is built once`)
  const aliases = await client.getAliases().then((r) => r.aliases)
  if (aliases.some((a) => a.alias_name === to)) throw new Error(`refusing: ${to} is an alias name`)
  const src = await client.getCollection(from)

  // 4. plan from payloads only
  const points: Array<{ id: string | number; payload: Record<string, unknown> }> = []
  let offset: string | number | undefined | null
  do {
    const res = await client.scroll(from, {
      filter: { must: [{ key: 'organizationId', match: { value: org } }] },
      with_payload: true, with_vector: false, limit: 1000, ...(offset != null ? { offset } : {}),
    })
    for (const p of res.points) points.push({ id: p.id, payload: (p.payload ?? {}) as Record<string, unknown> })
    offset = res.next_page_offset as string | number | null | undefined
  } while (offset != null && typeof offset !== 'object')
  const db = new PrismaClient()
  const rows = await loadRegistryRowsV2(db, org, 'bylaws').finally(() => db.$disconnect())
  const plan = planBuild(points, projectionDocs(rows))
  const report = { from, to, org, at: new Date().toISOString(), ...plan.report }
  if (dry) {
    console.log(JSON.stringify({ dry, ...report }, null, 2))
    return 0
  }

  if (lockFile) {
    if (fs.existsSync(lockFile)) throw new Error(`refusing: build lock ${lockFile} is held`)
    fs.writeFileSync(lockFile, JSON.stringify({ build: to, from, at: report.at, pid: process.pid }))
  }
  try {
    // 3. collection and payload indexes before any point
    const p = src.config.params
    await client.createCollection(to, {
      vectors: p.vectors, ...(p.sparse_vectors ? { sparse_vectors: p.sparse_vectors } : {}),
      on_disk_payload: p.on_disk_payload ?? true,
    } as Parameters<typeof client.createCollection>[1])
    for (const [field, schema] of Object.entries(BUILD_PAYLOAD_INDEXES)) {
      await client.createPayloadIndex(to, { field_name: field, field_schema: schema, wait: true })
    }
    // 5. kept points with their vectors
    const keep = new Map(plan.points.map((k) => [String(k.id), k.payload]))
    let written = 0
    offset = undefined
    do {
      const res = await client.scroll(from, {
        filter: { must: [{ key: 'organizationId', match: { value: org } }] },
        with_payload: false, with_vector: true, limit: 256, ...(offset != null ? { offset } : {}),
      })
      const batch = res.points.filter((pt) => keep.has(String(pt.id))).map((pt) => ({ id: pt.id, vector: pt.vector as never, payload: keep.get(String(pt.id))! }))
      if (batch.length) {
        await client.upsert(to, { wait: true, points: batch })
        written += batch.length
      }
      offset = res.next_page_offset as string | number | null | undefined
    } while (offset != null && typeof offset !== 'object')
    const count = await client.count(to, { exact: true }).then((c) => c.count)
    if (count !== plan.points.length || written !== plan.points.length) throw new Error(`wrote ${written}, counted ${count}, planned ${plan.points.length}`)
    const snap = await client.createSnapshot(to, { wait: true })
    const out = { ...report, written, count, snapshot: snap?.name ?? null }
    fs.writeFileSync(opt('report', `build-report-${to}.json`), JSON.stringify(out, null, 1))
    console.log(JSON.stringify(out, null, 2))
    return 0
  } finally {
    if (lockFile && fs.existsSync(lockFile)) fs.unlinkSync(lockFile)
  }
}

main().then((code) => process.exit(code), (e: Error) => {
  console.error(e.message.replace(/postgres(?:ql)?:\/\/\S+/g, '<url>').slice(0, 400))
  process.exit(1)
})
