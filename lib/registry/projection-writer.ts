/**
 * The projection as the ONLY writer of bylaws payloads (plan P2 ST2.04.01
 * bar "0 other writers"; S2.06, S2.07), behind FORGE_INGEST_PROJECTION=1:
 *
 * - lib/rag/index-core.ts (the app's bylaws index path) writes, for each
 *   passage, the payload projectChunks() builds from the registry, instead
 *   of its own six keys. A file whose document is not in the registry fails
 *   (recorded, retried), never written unstamped.
 * - scripts/registry-sync-payload.ts writes syncPayloads(): the projection's
 *   document part (documentPayload), not the v1 registry payload. A collapsed
 *   point (one point per distinct text, several documents) keeps its copy
 *   lists (COLLAPSED_ONLY_KEYS); only the document fields are refreshed.
 *
 * Off (the default) both write exactly as before.
 */
import {
  DOCUMENT_KEYS, documentPayload, project, projectionDocs, ProjectionInvariantError,
  type ProjectedPayload, type ProjectionBase, type ProjectionDoc, type ProjectionUnit, type RegistryRowV2,
} from './projection'

export function projectionWriterEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.FORGE_INGEST_PROJECTION === '1'
}

/** (lang, script) from the letters, Devanagari vs Latin; mirrors services/ingest projection.lang_of. */
export function langOf(text: string): { lang: string; script: string } {
  let deva = 0
  let latn = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    if (cp >= 0x0900 && cp <= 0x097f && /\p{L}|\p{M}/u.test(ch)) deva++
    else if (cp < 128 && /[A-Za-z]/.test(ch)) latn++
  }
  const total = deva + latn
  if (total === 0) return { lang: 'und', script: 'Zyyy' }
  if (deva / total >= 0.8) return { lang: 'hi', script: 'Deva' }
  if (latn / total >= 0.8) return { lang: 'en', script: 'Latn' }
  return { lang: 'mixed', script: 'mixed' }
}

export interface IndexedDoc { organizationId: string; server: string; path: string; fileName: string }
export interface IndexedChunk { index: number; text: string }

function docFor(docs: Map<string, ProjectionDoc>, rows: RegistryRowV2[], d: IndexedDoc): ProjectionDoc {
  const row = rows.find((r) => r.server === d.server && r.path === d.path)
  const doc = row ? docs.get(row.id) : undefined
  if (!doc) throw new ProjectionInvariantError(`${d.path}: not in the registry; the projection writes only registry documents`)
  return doc
}

function unitsOf(chunks: IndexedChunk[]): ProjectionUnit[] {
  return chunks.map((c) => ({
    chunkIndex: c.index, text: c.text, kind: 'text', page: null, pageEnd: null, clausePath: [], tableId: null, parentId: null,
    ...langOf(c.text), quality: null,
  }))
}

/** The projected payloads of a file's passages (index-core's chunks). */
export function projectChunks(rows: RegistryRowV2[], d: IndexedDoc, chunks: IndexedChunk[], build?: ProjectionBase['build'], docs = projectionDocs(rows)): ProjectedPayload[] {
  return project({ ...d, build }, docFor(docs, rows, d), unitsOf(chunks))
}

/** Chunks with their projected payload; refuses a payload that is not the chunk's. */
export function mergeProjected(d: IndexedDoc, chunks: IndexedChunk[], payloads: Array<Record<string, unknown>>) {
  if (payloads.length !== chunks.length) throw new ProjectionInvariantError(`${payloads.length} payloads for ${chunks.length} chunks`)
  return chunks.map((c, i) => {
    const p = payloads[i]!
    if (p.chunkIndex !== c.index || p.text !== c.text || p.path !== d.path || p.server !== d.server) {
      throw new ProjectionInvariantError(`chunk ${c.index}: the projected payload is not this chunk's`)
    }
    return { ...d, chunkIndex: c.index, text: c.text, payload: p }
  })
}

export type ProjectionHook = (d: IndexedDoc, chunks: IndexedChunk[], collection?: string) => Promise<Array<Record<string, unknown>>>

/** A hook for index-core that reads the registry (cached `ttlMs` per organisation) and projects. */
export function registryProjectionHook(load: (organizationId: string) => Promise<RegistryRowV2[]>, ttlMs = 5 * 60_000): ProjectionHook {
  const cache = new Map<string, { at: number; rows: RegistryRowV2[]; docs: Map<string, ProjectionDoc> }>()
  return async (d, chunks, collection) => {
    let hit = cache.get(d.organizationId)
    if (!hit || Date.now() - hit.at > ttlMs) {
      const rows = await load(d.organizationId)
      hit = { at: Date.now(), rows, docs: projectionDocs(rows) }
      cache.set(d.organizationId, hit)
    }
    return projectChunks(hit.rows, d, chunks, { collection: collection ?? null, ingestedAt: new Date().toISOString(), chunker: 'app chunkText' }, hit.docs)
  }
}

/** Keys a collapsed point (several documents, one text) owns: never overwritten from one document. */
export const COLLAPSED_ONLY_KEYS = ['docIds', 'states', 'isModelCopy', 'adoptedBy', 'copyClusterId'] as const

/** Per registry document: the payload for its own points, and for collapsed points that keep its path. */
export function syncPayloads(rows: RegistryRowV2[]): Map<string, { full: Record<string, unknown>; collapsed: Record<string, unknown> }> {
  const out = new Map<string, { full: Record<string, unknown>; collapsed: Record<string, unknown> }>()
  for (const [id, doc] of projectionDocs(rows)) {
    const full = documentPayload(doc)
    const collapsed = Object.fromEntries(DOCUMENT_KEYS.filter((k) => !(COLLAPSED_ONLY_KEYS as readonly string[]).includes(k)).map((k) => [k, full[k] ?? null]))
    out.set(id, { full, collapsed })
  }
  return out
}
