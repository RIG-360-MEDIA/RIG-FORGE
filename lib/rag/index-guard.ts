/**
 * Index writers vs the hybrid collection.
 *
 * The live bylaws collection has an UNNAMED dense vector plus a named sparse
 * vector "bm25". Qdrant's upsert replaces the whole point: a writer that sends
 * only the dense vector leaves the point without its bm25 vector and without
 * every payload field it did not send (the registry fields). Nothing fails and
 * nobody is told. This module is the one place that decides how chunks are
 * written so that cannot happen quietly.
 *
 *  1. GUARD (always on). Before the first write the target collection's config
 *     is read (cached). If it has a sparse vector and this writer does not
 *     supply it, the write is refused with DenseWriteRefusedError and a log
 *     line. Unreadable config also refuses (fail closed).
 *  2. SPARSE-AWARE PATH (RAG_INDEX_WRITE_SPARSE=1, default off). For a
 *     collection whose only sparse vector is "bm25", the bm25 vector is built
 *     by rag-core /v1/sparse (kind "document", the same scheme as the build
 *     script) and written together with the dense vector as {"": dense,
 *     bm25: sparse}. Fields already on the existing point (the registry
 *     payload, anything else) are carried over; the chunk's own fields and
 *     textHash are refreshed. Everything that can fail (sparse for ALL chunks,
 *     reading the existing payloads) happens BEFORE the first write, so a
 *     failure writes nothing.
 *
 * Pure of I/O: Qdrant, rag-core and the collection info come in as interfaces
 * (see lib/rag/qdrant.ts for the live wiring).
 */
import { textHashOf } from './v2/group'

export const WRITE_SPARSE_FLAG = 'RAG_INDEX_WRITE_SPARSE'
export const SPARSE_AVGDL_ENV = 'RAG_INDEX_SPARSE_AVGDL'
/** Points per upsert request (same as qdrant.ts). */
export const UPSERT_BATCH = 256
/** Texts per rag-core /v1/sparse call (its limit is 256 texts; smaller keeps calls under the 4 s timeout). */
export const SPARSE_BATCH = 64

const SPARSE_NAME = 'bm25'
/** Payload keys a chunk owns: rewritten from the new text, never carried over. */
const CHUNK_KEYS = new Set(['organizationId', 'server', 'path', 'fileName', 'chunkIndex', 'text', 'textHash'])

type Env = Record<string, string | undefined>

export function writeSparseEnabled(env: Env = process.env): boolean {
  // The process's own variable is named literally (config/flags.json readBy; tests/unit/config-status.test.ts reads this file for it).
  const raw = env === process.env ? process.env.RAG_INDEX_WRITE_SPARSE : env[WRITE_SPARSE_FLAG]
  const v = raw?.trim().toLowerCase()
  return v === '1' || v === 'true'
}

export interface SparseVector { indices: number[]; values: number[] }

export interface WritableChunk {
  organizationId: string
  server: string
  path: string
  fileName: string
  chunkIndex: number
  text: string
  vector: number[]
  /** Extra payload fields of this chunk (e.g. `page`, `reader` for scanned documents). Never overrides the chunk's own fields. */
  extra?: Record<string, unknown>
}

export interface WritePoint {
  id: string
  vector: number[] | { ''?: number[]; [name: string]: number[] | SparseVector | undefined }
  payload: Record<string, unknown>
}

export interface CollectionInfoSource { getCollection(name: string): Promise<unknown> }
export interface PointWriter {
  upsert(collection: string, points: WritePoint[]): Promise<void>
  retrieve(collection: string, ids: string[]): Promise<Array<{ id: string | number; payload?: Record<string, unknown> | null }>>
}
export interface SparseClient { sparseDocuments(texts: string[], avgdl: number): Promise<SparseVector[]> }

export interface WriteDeps {
  info: CollectionInfoCache
  writer: PointWriter
  sparse: SparseClient
  idOf: (c: { organizationId: string; server: string; path: string; chunkIndex: number }) => string
  /** Registry payload of a document (e.g. from lib/registry/index-stamp), merged over the carried-over fields. Optional. */
  registry?: (doc: { organizationId: string; server: string; path: string }) => Promise<Record<string, unknown> | null>
  log?: (message: string) => void
  env?: Env
}

/** The writer would leave a point without a vector the collection holds. Nothing was written. */
export class DenseWriteRefusedError extends Error {
  constructor(public readonly collection: string, reason: string) {
    super(`Index write to "${collection}" REFUSED: ${reason}`)
    this.name = 'DenseWriteRefusedError'
  }
}

/** The sparse-aware path could not build a complete point. Nothing was written. */
export class SparseWriteFailedError extends Error {
  constructor(public readonly collection: string, reason: string) {
    super(`Sparse-aware index write to "${collection}" failed, nothing written: ${reason}`)
    this.name = 'SparseWriteFailedError'
  }
}

/** Names of the sparse vectors in a Qdrant getCollection answer. */
export function sparseNamesOf(info: unknown): string[] {
  const sv = (info as { config?: { params?: { sparse_vectors?: unknown } } } | null)?.config?.params?.sparse_vectors
  return sv && typeof sv === 'object' ? Object.keys(sv) : []
}

export interface CollectionInfoCache {
  get(collection: string): Promise<unknown>
  forget(collection: string): void
}

/** Cached collection config (a collection's vector config changes rarely; a failed read is never cached). */
export function createCollectionInfoCache(
  source: CollectionInfoSource,
  o: { ttlMs?: number; now?: () => number } = {},
): CollectionInfoCache {
  const ttl = o.ttlMs ?? 5 * 60_000
  const now = o.now ?? Date.now
  const cache = new Map<string, { at: number; info: unknown }>()
  return {
    async get(collection) {
      const hit = cache.get(collection)
      if (hit && now() - hit.at < ttl) return hit.info
      const info = await source.getCollection(collection)
      cache.set(collection, { at: now(), info })
      return info
    },
    forget(collection) { cache.delete(collection) },
  }
}

type Plan = { mode: 'dense' } | { mode: 'sparse'; avgdl: number }

async function plan(collection: string, d: WriteDeps, log: (m: string) => void): Promise<Plan> {
  const env = d.env ?? process.env
  const refuse = (reason: string): never => {
    log(`[index-guard] REFUSED write to ${collection}: ${reason}`)
    throw new DenseWriteRefusedError(collection, reason)
  }
  let info: unknown
  try {
    info = await d.info.get(collection)
  } catch (e) {
    return refuse(`its vector config could not be read (${e instanceof Error ? e.message : 'error'}), so a dense-only write cannot be ruled out as damaging`)
  }
  const names = sparseNamesOf(info)
  if (names.length === 0) return { mode: 'dense' }
  const how = `it has sparse vector(s) [${names.join(', ')}]`
  if (!writeSparseEnabled(env)) {
    return refuse(`${how} and this writer supplies none; a dense-only upsert would silently drop the sparse vector and the registry fields. Set ${WRITE_SPARSE_FLAG}=1 (with ${SPARSE_AVGDL_ENV}) or use the hybrid build script`)
  }
  if (names.length !== 1 || names[0] !== SPARSE_NAME) {
    return refuse(`${how}; this writer can only supply "${SPARSE_NAME}"`)
  }
  const avgdl = Number(env === process.env ? process.env.RAG_INDEX_SPARSE_AVGDL : env[SPARSE_AVGDL_ENV])
  if (!Number.isFinite(avgdl) || avgdl <= 0) {
    log(`[index-guard] sparse write to ${collection} not possible: ${SPARSE_AVGDL_ENV} is not set to the collection's average passage length`)
    throw new SparseWriteFailedError(collection, `${SPARSE_AVGDL_ENV} is not set (the collection's avgdl, from its build manifest, is needed to weight documents like the build did)`)
  }
  return { mode: 'sparse', avgdl }
}

function densePoint(c: WritableChunk, d: WriteDeps): WritePoint {
  return {
    id: d.idOf(c),
    vector: c.vector,
    payload: { ...(c.extra ?? {}), organizationId: c.organizationId, server: c.server, path: c.path, fileName: c.fileName, chunkIndex: c.chunkIndex, text: c.text },
  }
}

async function sparseVectors(chunks: WritableChunk[], avgdl: number, collection: string, d: WriteDeps, log: (m: string) => void): Promise<SparseVector[]> {
  const out: SparseVector[] = []
  try {
    for (let i = 0; i < chunks.length; i += SPARSE_BATCH) {
      const part = chunks.slice(i, i + SPARSE_BATCH)
      const got = await d.sparse.sparseDocuments(part.map((c) => c.text), avgdl)
      if (!Array.isArray(got) || got.length !== part.length) throw new Error(`rag-core returned ${Array.isArray(got) ? got.length : 'no'} vectors for ${part.length} texts`)
      got.forEach((v, j) => {
        if (!v || !Array.isArray(v.indices) || v.indices.length === 0 || v.indices.length !== v.values?.length) {
          throw new Error(`empty or malformed sparse vector for chunk ${part[j]!.chunkIndex} of ${part[j]!.path}`)
        }
      })
      out.push(...got)
    }
  } catch (e) {
    const why = e instanceof Error ? e.message : 'error'
    log(`[index-guard] sparse vectors failed for ${chunks[0]?.path ?? '?'} (${chunks.length} chunks): ${why}; nothing written to ${collection}`)
    throw new SparseWriteFailedError(collection, why)
  }
  return out
}

/** Existing payloads of the chunks' points, by id (to carry the registry fields over a rewrite). */
async function existingPayloads(chunks: WritableChunk[], collection: string, d: WriteDeps, log: (m: string) => void): Promise<Map<string, Record<string, unknown>>> {
  const found = new Map<string, Record<string, unknown>>()
  try {
    for (let i = 0; i < chunks.length; i += UPSERT_BATCH) {
      const ids = chunks.slice(i, i + UPSERT_BATCH).map((c) => d.idOf(c))
      for (const r of await d.writer.retrieve(collection, ids)) if (r.payload) found.set(String(r.id), r.payload)
    }
  } catch (e) {
    const why = `existing payloads could not be read (${e instanceof Error ? e.message : 'error'}); a rewrite would drop the registry fields`
    log(`[index-guard] ${why}; nothing written to ${collection}`)
    throw new SparseWriteFailedError(collection, why)
  }
  return found
}

async function registryFor(chunks: WritableChunk[], collection: string, d: WriteDeps, log: (m: string) => void): Promise<Map<string, Record<string, unknown>>> {
  const byDoc = new Map<string, Record<string, unknown>>()
  if (!d.registry) return byDoc
  try {
    for (const c of chunks) {
      const key = `${c.organizationId}\u0000${c.server}\u0000${c.path}`
      if (byDoc.has(key)) continue
      const r = await d.registry(c)
      if (r) byDoc.set(key, r)
    }
  } catch (e) {
    const why = `registry payload could not be read (${e instanceof Error ? e.message : 'error'})`
    log(`[index-guard] ${why}; nothing written to ${collection}`)
    throw new SparseWriteFailedError(collection, why)
  }
  return byDoc
}

/**
 * Write chunks to a collection, refusing what would damage it. Throws
 * DenseWriteRefusedError (guard) or SparseWriteFailedError (sparse path); in
 * both cases before anything has been written.
 */
export async function writeChunks(chunks: WritableChunk[], collection: string, d: WriteDeps): Promise<void> {
  if (chunks.length === 0) return
  const log = d.log ?? ((m: string) => console.error(m))
  const p = await plan(collection, d, log)

  if (p.mode === 'dense') {
    for (let i = 0; i < chunks.length; i += UPSERT_BATCH) {
      await d.writer.upsert(collection, chunks.slice(i, i + UPSERT_BATCH).map((c) => densePoint(c, d)))
    }
    return
  }

  // Everything that can fail comes first; the writes below then only fail on Qdrant itself.
  const sparse = await sparseVectors(chunks, p.avgdl, collection, d, log)
  const existing = await existingPayloads(chunks, collection, d, log)
  const registry = await registryFor(chunks, collection, d, log)

  const points: WritePoint[] = chunks.map((c, i) => {
    const id = d.idOf(c)
    const carried = Object.fromEntries(Object.entries(existing.get(id) ?? {}).filter(([k]) => !CHUNK_KEYS.has(k)))
    const reg = registry.get(`${c.organizationId}\u0000${c.server}\u0000${c.path}`) ?? {}
    return {
      id,
      vector: { '': c.vector, [SPARSE_NAME]: sparse[i]! },
      payload: {
        ...carried,
        ...reg,
        ...(c.extra ?? {}),
        organizationId: c.organizationId, server: c.server, path: c.path, fileName: c.fileName,
        chunkIndex: c.chunkIndex, text: c.text, textHash: textHashOf(c.text),
      },
    }
  })
  for (let i = 0; i < points.length; i += UPSERT_BATCH) {
    await d.writer.upsert(collection, points.slice(i, i + UPSERT_BATCH))
  }
}

// ── The real sparse client: rag-core /v1/sparse, the way lib/rag/hybrid.ts calls it ────────────────

/** Needs `base` and `headers` from lib/rag/hybrid.ts (ragCoreBase, Cloudflare Access headers); injected so this file stays pure. */
export function httpSparseClient(o: { base: () => string | null; headers: () => Record<string, string>; timeoutMs?: number; fetchFn?: typeof fetch }): SparseClient {
  return {
    async sparseDocuments(texts, avgdl) {
      const base = o.base()
      if (!base) throw new Error('no RAG_CORE_URL or TRIJYA_NAS_BASE_URL')
      const res = await (o.fetchFn ?? fetch)(`${base}/v1/sparse`, {
        method: 'POST', headers: o.headers(), body: JSON.stringify({ texts, kind: 'document', avgdl }),
        signal: AbortSignal.timeout(o.timeoutMs ?? Number(process.env.RAG_CORE_TIMEOUT_MS ?? 4000) * 5),
      })
      if (!res.ok) throw new Error(`/v1/sparse: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 120)}`)
      const r = (await res.json()) as { vectors?: SparseVector[] }
      if (!Array.isArray(r.vectors) || r.vectors.length !== texts.length) throw new Error('/v1/sparse: bad response')
      return r.vectors
    },
  }
}
