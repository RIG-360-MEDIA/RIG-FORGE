/**
 * Nightly drift check (plan P2 ST2.04.02, AR2-07; M-OPS-05, TH-13(f)):
 * every point of a collection is compared with the registry fields the
 * projection would give it. Read only, on both sides.
 *
 *   npx tsx scripts/registry-drift.ts --collection <name|alias> [--mode v1|v2] [--org trijya]
 *        [--env .env.local] [--out drift-<date>.json]
 *
 * --mode v1  a collection stamped by the old payload sync: expected fields are
 *            lib/registry/payload.ts over APPROVED rows (the live sync's rule).
 *            First run on the production collection must reproduce the known
 *            1,219 unstamped points (plan VALIDATE); if not, the checker is wrong.
 * --mode v2  a collection built through the projection: expected fields are
 *            lib/registry/projection.ts DOCUMENT_KEYS over every non-rejected row.
 *
 * Exit 0: no drift. Exit 1: drift or unstamped points (the nightly runner
 * alerts, S7.02). Exit 2: the check could not run. The Qdrant key used is
 * QDRANT_READ_API_KEY, else QDRANT_API_KEY (never the write key). Keys and
 * the database URL are never printed.
 */
import fs from 'node:fs'

import { QdrantClient } from '@qdrant/js-client-rest'

import { loadEnvFile } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)

function readOnlyQdrant(): QdrantClient {
  const raw = process.env.QDRANT_URL?.trim()
  if (!raw) throw new Error('QDRANT_URL is not set')
  const u = new URL(raw)
  return new QdrantClient({
    url: `${u.protocol}//${u.host}`,
    apiKey: process.env.QDRANT_READ_API_KEY?.trim() || process.env.QDRANT_API_KEY?.trim() || undefined,
    port: u.port ? undefined : null,
    prefix: u.pathname.replace(/\/+$/, '') || undefined,
    checkCompatibility: false,
  } as ConstructorParameters<typeof QdrantClient>[0])
}

async function main(): Promise<number> {
  loadEnvFile(opt('env', '.env.local'))
  const collection = opt('collection', '')
  const mode = opt('mode', 'v2')
  const org = opt('org', 'trijya')
  if (!collection) throw new Error('--collection is required')
  if (mode !== 'v1' && mode !== 'v2') throw new Error('--mode must be v1 or v2')
  const { REGISTRY_PAYLOAD_KEYS, registryPayloads } = await import('../lib/registry/payload')
  const { DOCUMENT_KEYS, documentPayload, projectionDocs } = await import('../lib/registry/projection')
  const { loadRegistryRowsV2 } = await import('../lib/registry/projection-store')
  const { driftOf, exitCodeFor } = await import('../lib/registry/drift')
  const { PrismaClient } = await import('@prisma/client')

  const keys: readonly string[] = mode === 'v1' ? REGISTRY_PAYLOAD_KEYS : DOCUMENT_KEYS
  const client = readOnlyQdrant()
  const points: Array<{ id: string | number; payload: Record<string, unknown> }> = []
  const passages = new Map<string, number>()
  let offset: string | number | undefined | null
  const started = Date.now()
  do {
    const res = await client.scroll(collection, {
      filter: { must: [{ key: 'organizationId', match: { value: org } }] },
      with_payload: ['server', 'path', ...keys], with_vector: false, limit: 1000,
      ...(offset !== undefined && offset !== null ? { offset } : {}),
    })
    for (const p of res.points) {
      const payload = (p.payload ?? {}) as Record<string, unknown>
      points.push({ id: p.id, payload })
      const k = `${payload.server}\u0000${payload.path}`
      passages.set(k, (passages.get(k) ?? 0) + 1)
    }
    offset = res.next_page_offset as string | number | null | undefined
  } while (offset !== undefined && offset !== null)

  const db = new PrismaClient()
  let expected: Map<string, Record<string, unknown>>
  try {
    const rows = (await loadRegistryRowsV2(db, org, 'bylaws', mode === 'v1'))
      .map((r) => ({ ...r, indexedPassages: passages.get(`${r.server}\u0000${r.path}`) ?? 0 }))
    if (mode === 'v1') {
      expected = new Map([...registryPayloads(rows)].map(([id, p]): [string, Record<string, unknown>] => [id, p as unknown as Record<string, unknown>]))
    } else {
      expected = new Map([...projectionDocs(rows)].map(([id, d]): [string, Record<string, unknown>] => [id, documentPayload(d)]))
    }
  } finally {
    await db.$disconnect()
  }
  const report = driftOf(points, expected, keys, (p) => (typeof p.docId === 'string' && p.docId ? p.docId : null))
  const out = { collection, mode, org, at: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), registryDocuments: expected.size, ...report }
  const file = opt('out', `drift-${new Date().toISOString().slice(0, 10)}.json`)
  fs.writeFileSync(file, JSON.stringify(out, null, 2))
  console.log(JSON.stringify({ file, points: report.points, unstamped: report.unstamped, unknownDoc: report.unknownDoc, drifted: report.drifted, byKey: report.byKey }))
  return exitCodeFor(report)
}

main().then((code) => process.exit(code), (e: Error) => {
  console.error(`registry-drift: ${e.message.slice(0, 300)}`)
  process.exit(2)
})
