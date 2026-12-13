/**
 * Qdrant wrapper for RAG chunk indices. Multi-tenant via an `organizationId`
 * payload field filtered on every query — mirrors the org-scoping pattern
 * lib/db.ts enforces for Postgres, since Qdrant has no equivalent of that
 * Prisma extension to fall back on.
 *
 * Supports multiple independent collections (e.g. the general NAS index and
 * the separate Trijya bylaws index) — every function takes an optional
 * `collection` override and defaults to the general-purpose one.
 */
import { anyFound, isIdentityDocument, maskSensitive } from '@/lib/privacy/sensitive'
import { ragConfigProblems } from './config'
import { createHash } from 'crypto'
import { QdrantClient } from '@qdrant/js-client-rest'

import { cleanPassage } from './chunk'
import { EMBEDDING_DIM, embedQueries, embedQuery, inputPrefixes } from './embeddings'
import { httpRagCore, hybridEnabled, hybridSearch, RagCoreUnavailableError, type HybridDeps } from './hybrid'
import { checkIndexVersion } from './index-version'
import { asRescuedHits, newRescueContext, rerankFirst, rerankRescue, rescuedOnly, rescuePool, type RescueContext } from './rescue'
import { dedupePassages, defaultCopyPreference, fetchDistinct, type CopyPreference } from './dedupe'
import { languageDecision } from './language-tiers'
import { analyzeQuery, describeConstraints, describeConstraintsHindi, documentPriority, isConstrained, matchPassage, mightMatch, rank, type QueryConstraints } from './query-match'
import { trace } from './trace'

const QDRANT_URL = process.env.QDRANT_URL?.trim()
const QDRANT_API_KEY = process.env.QDRANT_API_KEY?.trim() || undefined // "" (local/no-auth) must not become a real header
export const COLLECTION = process.env.QDRANT_COLLECTION?.trim() || 'nas_documents'
export const BYLAWS_COLLECTION = process.env.QDRANT_BYLAWS_COLLECTION?.trim() || 'trijya_bylaws'

export function isQdrantConfigured(): boolean {
  return !!QDRANT_URL
}

let client: QdrantClient | null = null
export function getClient(): QdrantClient {
  if (!QDRANT_URL) throw new Error('QDRANT_URL is not configured')
  if (!client) {
    // The client defaults to :6333 whenever the URL string has no explicit
    // port — wrong for Qdrant Cloud, whose cluster URLs serve HTTPS on the
    // implicit 443 and have no port in them. Passing `port: null` here
    // (distinct from omitting it, which falls back to the 6333 default)
    // stops it from appending one.
    const u = new URL(QDRANT_URL)
    const port = u.port ? undefined : null
    // Qdrant can also be the one on TRIJYA-3, reached through the NAS
    // connector (QDRANT_URL=https://<nas host>/qdrant). Then the path is the
    // client's prefix, and the request must carry the same Cloudflare Access
    // service token as every other connector call, or Cloudflare rejects it.
    const prefix = u.pathname.replace(/\/+$/, '') || undefined
    const nasHost = (() => { try { return new URL(process.env.TRIJYA_NAS_BASE_URL ?? '').host } catch { return '' } })()
    const cfId = process.env.CF_ACCESS_CLIENT_ID, cfSecret = process.env.CF_ACCESS_CLIENT_SECRET
    const headers = u.host === nasHost && cfId && cfSecret
      ? { 'CF-Access-Client-Id': cfId, 'CF-Access-Client-Secret': cfSecret }
      : undefined
    client = new QdrantClient({
      url: `${u.protocol}//${u.host}`, apiKey: QDRANT_API_KEY, port, prefix, headers,
      // The version handshake is one more round trip on every cold start, and
      // its only effect is a console warning.
      checkCompatibility: false,
    })
  }
  return client
}

/**
 * A search index that is missing or built for another embedding size is an
 * outage, not something to paper over (gaps F2, F3, invariant I-2). The old
 * code recreated a missing collection EMPTY, so every search quietly returned
 * nothing and the assistant fell back to general knowledge. Now a missing or
 * mismatched collection is an error the caller shows as "search unavailable".
 *
 * Creating a collection is allowed only for development copies (names that
 * start with "dev_") or when RAG_ALLOW_CREATE_COLLECTION=1 is set for a
 * deliberate first build.
 */
export class SearchIndexUnavailableError extends Error {
  constructor(public readonly collection: string, reason: string) {
    super(`Search index "${collection}" is unavailable: ${reason}`)
    this.name = 'SearchIndexUnavailableError'
  }
}

function mayCreate(collection: string): boolean {
  return collection.startsWith('dev_') || process.env.RAG_ALLOW_CREATE_COLLECTION === '1'
}

function vectorSize(info: unknown): number | null {
  const vectors = (info as { config?: { params?: { vectors?: unknown } } } | null)?.config?.params?.vectors
  if (vectors && typeof vectors === 'object' && 'size' in vectors) {
    const size = (vectors as { size?: unknown }).size
    return typeof size === 'number' ? size : null
  }
  return null // named vectors: checked by the indexer that built them
}

const collectionReady = new Map<string, Promise<void>>()
export function ensureCollection(collection: string = COLLECTION): Promise<void> {
  let ready = collectionReady.get(collection)
  if (!ready) {
    ready = (async () => {
      // Gap C3: lost or mismatched settings are refused, not defaulted.
      const problems = ragConfigProblems()
      if (problems.length) throw new SearchIndexUnavailableError(collection, `search settings: ${problems.join('; ')}`)
      const c = getClient()
      const { exists } = await c.collectionExists(collection)
      if (!exists) {
        if (!mayCreate(collection)) throw new SearchIndexUnavailableError(collection, 'it does not exist')
        await c.createCollection(collection, {
          vectors: { size: EMBEDDING_DIM, distance: 'Cosine' },
        })
      } else {
        const size = vectorSize(await c.getCollection(collection).catch(() => null))
        if (size !== null && size !== EMBEDDING_DIM) {
          throw new SearchIndexUnavailableError(
            collection,
            `it holds ${size}-dimension vectors but the app embeds ${EMBEDDING_DIM}; check HF_EMBEDDING_MODEL and HF_EMBEDDING_DIM`,
          )
        }
        // Gap F3: the registry says what built this index; the app must match.
        const prefixes = inputPrefixes()
        const mismatches = await checkIndexVersion(collection, {
          embedder: process.env.HF_EMBEDDING_MODEL?.trim() ?? '', dims: EMBEDDING_DIM,
          queryPrefix: prefixes.query, passagePrefix: prefixes.passage,
        })
        if (mismatches.length) throw new SearchIndexUnavailableError(collection, `index version: ${mismatches.join('; ')}`)
      }
      // Payload indexes on every field we filter by. Without them every
      // filtered search and delete is a scan of the whole collection, and
      // filtered vector search can return fewer results than asked for. The
      // chunkIndex range index is also what makes pruneStaleChunks efficient.
      // Idempotent: creating an index that already exists is harmless, so this
      // also upgrades collections created before these were added.
      await Promise.all([
        c.createPayloadIndex(collection, { field_name: 'organizationId', field_schema: 'keyword', wait: true }),
        c.createPayloadIndex(collection, { field_name: 'server', field_schema: 'keyword', wait: true }),
        c.createPayloadIndex(collection, { field_name: 'path', field_schema: 'keyword', wait: true }),
        c.createPayloadIndex(collection, { field_name: 'chunkIndex', field_schema: 'integer', wait: true }),
      ].map((p) => p.catch(() => {})))
    })().catch((e) => {
      collectionReady.delete(collection) // allow retry on next call
      throw e
    })
    collectionReady.set(collection, ready)
  }
  return ready
}

/** Qdrant answers 404 when the collection itself does not exist. */
function isMissingCollection(e: unknown): boolean {
  return (e as { status?: number } | null)?.status === 404
}

/**
 * Run an operation against a collection. If the collection vanished while the
 * app was running, forget it and fail closed: the next call checks again, and
 * an admin restores it from a snapshot (runbook: collection missing).
 */
async function withCollection<T>(collection: string, op: () => Promise<T>): Promise<T> {
  await ensureCollection(collection)
  try {
    return await op()
  } catch (e) {
    if (!isMissingCollection(e)) throw e
    collectionReady.delete(collection)
    throw new SearchIndexUnavailableError(collection, 'it disappeared while the app was running')
  }
}

/**
 * Every passage read from the index passes here (gaps A1, A2, invariant I-3):
 * identity and financial documents are dropped, identity numbers in any other
 * passage are masked, before the text can reach a model, a log or the screen.
 */
let maskedTotal = 0
function guardPayload(pl: ChunkPayload): ChunkPayload | null {
  if (!pl || isIdentityDocument(pl.path) || isIdentityDocument(pl.fileName)) return null
  const masked = maskSensitive(cleanPassage(pl.text ?? ''))
  if (anyFound(masked.found)) {
    maskedTotal++
    if (maskedTotal % 50 === 1) console.warn('[privacy] identity numbers masked in a passage', { path: pl.path, found: masked.found, total: maskedTotal })
  }
  return { ...pl, text: masked.text }
}

/** Deterministic point id so re-indexing the same chunk overwrites in place. */
function pointId(organizationId: string, server: string, path: string, chunkIndex: number): string {
  const hash = createHash('sha256').update(`${organizationId}:${server}:${path}:${chunkIndex}`).digest('hex')
  return [hash.slice(0, 8), hash.slice(8, 12), hash.slice(12, 16), hash.slice(16, 20), hash.slice(20, 32)].join('-')
}

export interface ChunkPayload {
  organizationId: string
  server: string
  path: string
  fileName: string
  chunkIndex: number
  text: string
}

/** Points per upsert request. Qdrant rejects a request body over 32 MB; at
 * 384 dims plus ~1.2 KB of text a point is ~5 KB of JSON, so a whole large
 * document (5,000+ chunks) in one request gets close to that. 256 points is
 * ~1.3 MB, comfortably under it at any dimension we use (1024 for e5-large). */
const UPSERT_BATCH = 256

export async function upsertChunks(
  chunks: Array<ChunkPayload & { vector: number[] }>,
  collection: string = COLLECTION,
): Promise<void> {
  // In order, one batch at a time. Point ids are deterministic, so if a later
  // batch fails, re-indexing the file simply overwrites what was written.
  for (let i = 0; i < chunks.length; i += UPSERT_BATCH) {
    const batch = chunks.slice(i, i + UPSERT_BATCH)
    await withCollection(collection, () => getClient().upsert(collection, {
      wait: true,
      points: batch.map((chunk) => ({
        id: pointId(chunk.organizationId, chunk.server, chunk.path, chunk.chunkIndex),
        vector: chunk.vector,
        payload: {
          organizationId: chunk.organizationId,
          server: chunk.server,
          path: chunk.path,
          fileName: chunk.fileName,
          chunkIndex: chunk.chunkIndex,
          text: chunk.text,
        },
      })),
    }))
  }
}

/**
 * Delete chunks left over from a LONGER previous version of a file: everything
 * with chunkIndex >= keepCount.
 *
 * Replaces the old delete-everything-then-upsert sequence, which had two
 * problems: if the upsert failed after the delete, the file's chunks were gone
 * for good; and between the two calls the file was briefly unsearchable.
 * Point ids are deterministic per (org, server, path, chunkIndex), so upserting
 * the new chunks overwrites the old ones in place — only the tail beyond the
 * new length needs removing, and that is done AFTER the upsert succeeds.
 */
export async function pruneStaleChunks(
  organizationId: string,
  server: string,
  path: string,
  keepCount: number,
  collection: string = COLLECTION,
): Promise<void> {
  await withCollection(collection, () => getClient().delete(collection, {
    wait: true,
    filter: {
      must: [
        { key: 'organizationId', match: { value: organizationId } },
        { key: 'server', match: { value: server } },
        { key: 'path', match: { value: path } },
        { key: 'chunkIndex', range: { gte: keepCount } },
      ],
    },
  }))
}

/**
 * One passage, by where it is: (server, path, chunkIndex). Point ids are
 * deterministic, so this is a single lookup. The id includes the
 * organisation, and the payload's organisation is checked again, so a
 * passage of another organisation is never returned. Null when not indexed.
 */
export async function getPassage(
  organizationId: string,
  server: string,
  path: string,
  chunkIndex: number,
  collection: string = COLLECTION,
): Promise<ChunkPayload | null> {
  const pts = await withCollection(collection, () => getClient().retrieve(collection, {
    ids: [pointId(organizationId, server, path, chunkIndex)],
    with_payload: true,
    with_vector: false,
  }))
  const pl = pts[0]?.payload as unknown as ChunkPayload | undefined
  if (!pl || pl.organizationId !== organizationId) return null
  return guardPayload(pl)
}

export interface ChunkSearchHit extends ChunkPayload {
  score: number
}

/**
 * What a search may look in: only passages of these documents (`paths`),
 * and those of `preferred` ranked first. The Bylaws tab's State dropdown
 * (lib/rag/regions.ts stateScope): the chosen state's own documents only.
 */
export interface SearchScope {
  paths: string[]
  preferred: Set<string>
}

const documentsCache = new Map<string, { at: number; paths: Promise<string[]> }>()
const DOCUMENTS_TTL_MS = 10 * 60 * 1000

/**
 * Every document in a collection for an organisation, by path: the first
 * passage of each (chunkIndex 0, an indexed field), so one point per
 * document. Cached for 10 minutes; the bylaws index changes nightly.
 */
export function listDocumentPaths(organizationId: string, collection: string = COLLECTION): Promise<string[]> {
  const key = `${organizationId}\u0000${collection}`
  const had = documentsCache.get(key)
  if (had && Date.now() - had.at < DOCUMENTS_TTL_MS) return had.paths
  const paths = (async () => {
    const out = new Set<string>()
    let offset: string | number | undefined
    for (let page = 0; page < 50; page++) {
      const res = await withCollection(collection, () => getClient().scroll(collection, {
        filter: { must: [
          { key: 'organizationId', match: { value: organizationId } },
          { key: 'chunkIndex', match: { value: 0 } },
        ] },
        with_payload: ['path'],
        with_vector: false,
        limit: 500,
        ...(offset !== undefined ? { offset } : {}),
      }))
      for (const p of res.points) {
        const path = (p.payload as { path?: unknown } | null | undefined)?.path
        if (typeof path === 'string' && !isIdentityDocument(path)) out.add(path)
      }
      const next = res.next_page_offset
      if (next === null || next === undefined || typeof next === 'object') break
      offset = next
    }
    return [...out].sort()
  })()
  // A failed listing is not kept: the next call tries again.
  paths.catch(() => documentsCache.delete(key))
  documentsCache.set(key, { at: Date.now(), paths })
  return paths
}

const passagesCache = new Map<string, { at: number; rows: Promise<ChunkPayload[]> }>()

/**
 * Every passage of one SHORT document (an amendment slip, a G.O.), in order,
 * cached for 10 minutes. Refuses (throws) a document longer than `max`
 * passages: this is for amendments, not for reading whole bye-laws.
 */
export function listDocumentPassages(organizationId: string, collection: string, path: string, max = 80): Promise<ChunkPayload[]> {
  const key = `${organizationId}\u0000${collection}\u0000${path}`
  const had = passagesCache.get(key)
  if (had && Date.now() - had.at < DOCUMENTS_TTL_MS) return had.rows
  const rows = (async () => {
    const res = await withCollection(collection, () => getClient().scroll(collection, {
      filter: { must: [
        { key: 'organizationId', match: { value: organizationId } },
        { key: 'path', match: { value: path } },
      ] },
      with_payload: true,
      with_vector: false,
      limit: max + 1,
    }))
    if (res.points.length > max) throw new Error(`${path.split('/').pop()}: more than ${max} passages, not an amendment slip`)
    return res.points
      .map((p) => p.payload as unknown as ChunkPayload)
      .filter((pl) => pl?.organizationId === organizationId)
      .map((pl) => guardPayload(pl))
      .filter((pl): pl is ChunkPayload => pl !== null)
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
  })()
  rows.catch(() => passagesCache.delete(key))
  passagesCache.set(key, { at: Date.now(), rows })
  return rows
}

const headsCache = new Map<string, { at: number; heads: Promise<Map<string, string>> }>()

/**
 * The first passage of every document (its title page), by path, for the
 * document's year (lib/rag/years.ts). Same scroll as listDocumentPaths, with
 * the text, cut to HEAD_TEXT characters. Cached for 10 minutes.
 */
export function listDocumentHeads(organizationId: string, collection: string = COLLECTION): Promise<Map<string, string>> {
  const key = `${organizationId}\u0000${collection}`
  const had = headsCache.get(key)
  if (had && Date.now() - had.at < DOCUMENTS_TTL_MS) return had.heads
  const heads = (async () => {
    const out = new Map<string, string>()
    let offset: string | number | undefined
    for (let page = 0; page < 50; page++) {
      const res = await withCollection(collection, () => getClient().scroll(collection, {
        filter: { must: [
          { key: 'organizationId', match: { value: organizationId } },
          { key: 'chunkIndex', match: { value: 0 } },
        ] },
        with_payload: ['path', 'text'],
        with_vector: false,
        limit: 200,
        ...(offset !== undefined ? { offset } : {}),
      }))
      for (const p of res.points) {
        const pl = p.payload as { path?: unknown; text?: unknown } | null | undefined
        if (typeof pl?.path === 'string' && !isIdentityDocument(pl.path)) {
          out.set(pl.path, typeof pl.text === 'string' ? maskSensitive(pl.text.slice(0, HEAD_TEXT)).text : '')
        }
      }
      const next = res.next_page_offset
      if (next === null || next === undefined || typeof next === 'object') break
      offset = next
    }
    return out
  })()
  heads.catch(() => headsCache.delete(key))
  headsCache.set(key, { at: Date.now(), heads })
  return heads
}
const HEAD_TEXT = 1500

const firstPayloadsCache = new Map<string, { at: number; rows: Promise<Array<Record<string, unknown>>> }>()

/**
 * The payload of every document's first passage (one point per document),
 * limited to `fields` plus path and fileName: the registry fields the payload
 * sync copied there (lib/rag/versions.ts). Cached for 10 minutes.
 */
export function listFirstPassagePayloads(organizationId: string, collection: string, fields: string[]): Promise<Array<Record<string, unknown>>> {
  const key = `${organizationId}\u0000${collection}\u0000${fields.join(',')}`
  const had = firstPayloadsCache.get(key)
  if (had && Date.now() - had.at < DOCUMENTS_TTL_MS) return had.rows
  const rows = (async () => {
    const out: Array<Record<string, unknown>> = []
    let offset: string | number | undefined
    for (let page = 0; page < 50; page++) {
      const res = await withCollection(collection, () => getClient().scroll(collection, {
        filter: { must: [
          { key: 'organizationId', match: { value: organizationId } },
          { key: 'chunkIndex', match: { value: 0 } },
        ] },
        with_payload: ['path', 'fileName', ...fields],
        with_vector: false,
        limit: 500,
        ...(offset !== undefined ? { offset } : {}),
      }))
      for (const p of res.points) {
        const pl = p.payload as Record<string, unknown> | null | undefined
        if (pl && typeof pl.path === 'string' && !isIdentityDocument(pl.path)) out.push(pl)
      }
      const next = res.next_page_offset
      if (next === null || next === undefined || typeof next === 'object') break
      offset = next
    }
    return out
  })()
  rows.catch(() => firstPayloadsCache.delete(key))
  firstPayloadsCache.set(key, { at: Date.now(), rows })
  return rows
}

/**
 * Minimum cosine similarity for a passage to be returned at all. Without one,
 * search always returns `limit` passages however unrelated, and the assistant
 * will confidently cite irrelevant text.
 *
 * Calibrated on 2026-10-02 against real bge-small-en-v1.5 embeddings using
 * bylaw-style passages: at 0.50, 9 of 9 relevant passages were kept and 10 of
 * 12 irrelevant ones dropped; at 0.55 relevant answers start being lost. This
 * model's relevant and irrelevant score ranges OVERLAP, so this is a junk
 * filter, not a guarantee — it removes the clearly unrelated tail.
 * Re-calibrate if HF_EMBEDDING_MODEL changes.
 *
 * multilingual-e5-large (set RAG_MIN_SCORE=0.82 on Render), calibrated on
 * 14 Oct 2026 against trijya_bylaws_e5 after near-empty chunks were removed,
 * with 22 relevant and 18 irrelevant English/Hindi queries. Top-1 scores:
 * relevant 0.843-0.900 (English) and 0.838-0.890 (Hindi); irrelevant
 * 0.732-0.831. At 0.82, 16 of 18 irrelevant queries return nothing and every
 * relevant one keeps at least 6 of 8 hits; 0.83 cuts relevant queries down
 * to 3 hits, and at 0.84 one Hindi query returns nothing.
 */
const MIN_SCORE = Number(process.env.RAG_MIN_SCORE ?? 0.5)

export async function searchChunks(
  organizationId: string,
  vector: number[],
  limit = 8,
  collection: string = COLLECTION,
  minScore: number = MIN_SCORE,
  /** Only passages of these documents (see SearchScope). */
  paths?: string[],
  /** Which of two equally scored copies of a passage is kept (lib/rag/dedupe.ts). */
  prefer: CopyPreference<ChunkSearchHit> = defaultCopyPreference,
): Promise<ChunkSearchHit[]> {
  // No documents in scope: nothing to find. Never sent as an empty match-any.
  if (paths && paths.length === 0) return []
  // RC9: the same passage in many documents (36 copies of the BIS model
  // regulations) counts once: further pages are read only while copies
  // leave fewer than `limit` distinct passages (lib/rag/dedupe.ts).
  const page = async (offset: number, n: number): Promise<{ hits: ChunkSearchHit[]; read: number }> => {
    const res = await withCollection(collection, () => getClient().search(collection, {
      vector,
      limit: n,
      offset,
      filter: { must: [
        { key: 'organizationId', match: { value: organizationId } },
        ...(paths ? [{ key: 'path', match: { any: paths } }] : []),
      ] },
      with_payload: true,
      score_threshold: minScore,
      // Diagnosis counterfactual only (never set in production): exact kNN instead of HNSW.
      ...(process.env.DIAG_QDRANT_EXACT === '1' ? { params: { exact: true } } : {}),
    }))
    const out: ChunkSearchHit[] = []
    for (const r of res) {
      const p = guardPayload(r.payload as unknown as ChunkPayload)
      if (p) out.push({ ...p, score: r.score })
    }
    trace('search.page', { limit, offset, n, minScore, scoped: !!paths, scopeSize: paths?.length ?? null, hits: out })
    return { hits: out, read: res.length }
  }
  const distinct = await fetchDistinct(page, limit, Math.min(limit * DUP_OVERFETCH, MAX_FETCH), (hits) => dedupePassages(hits, Infinity, prefer))
  trace('search.distinct', { limit, minScore, scoped: !!paths, hits: distinct })
  return distinct
}

/** How many more hits a search reads than it returns, before copies are merged (RC9). */
const DUP_OVERFETCH = Number(process.env.RAG_DUP_OVERFETCH ?? 3)
const MAX_FETCH = 600

export interface HybridChunkSearchHit extends ChunkSearchHit {
  matchType: 'vector' | 'hybrid'
}

/** How much a keyword match can boost a passage's rank, relative to cosine
 * score (both roughly 0-1 scale). Additive re-rank, not a replacement for
 * the vector score — see searchChunksHybrid. */
const KEYWORD_BOOST_WEIGHT = Number(process.env.RAG_KEYWORD_BOOST_WEIGHT ?? 0.15)

const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'what', 'how', 'must', 'shall',
  // Common Hindi function words long enough to pass the length filter.
  'लिए', 'होगा', 'होगी', 'होंगे', 'करना', 'किया', 'गया', 'कितनी', 'कितना', 'क्या', 'कैसे', 'चाहिए', 'वाले', 'वाली',
])

/** Lower-cased, Unicode-normalised text. Comparing NFC on both sides keeps a
 * Devanagari word typed one way matching the same word stored another way. */
const fold = (text: string) => text.normalize('NFC').toLowerCase()

/** Word tokens in any script. Letters (\p{L}), combining marks (\p{M}, e.g.
 * Devanagari vowel signs, without which Hindi words split mid-word) and
 * digits. The old /[a-z0-9]+/ dropped every Hindi word, so a Hindi query
 * never got a keyword boost. */
function keywordTokens(text: string): string[] {
  return Array.from(new Set(fold(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])).filter((t) => t.length > 2 && !STOPWORDS.has(t))
}

/**
 * Pure re-ranking step, split out from searchChunksHybrid so it's testable
 * on a synthetic candidate array without a live Qdrant (see scripts/test-rag.ts).
 * Boosts candidates sharing query keywords, re-sorts, truncates to `limit`.
 */
/**
 * Whole-word keyword match (gap B10): "far" must not match "farm" or
 * "farther". A token of 5 or more letters also matches longer forms of the
 * same word ("setback" -> "setbacks"), which plain stemming would give.
 */
export function tokenMatches(token: string, text: string): boolean {
  const words = new Set(fold(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
  if (words.has(token)) return true
  // Hindi inflects by suffix (भवन -> भवनों): a shorter stem is enough there.
  const min = /\p{Script=Devanagari}/u.test(token) ? 3 : 5
  if (token.length < min) return false
  for (const w of words) if (w.startsWith(token) && w.length - token.length <= 3) return true
  return false
}

export function rerankByKeyword<T extends { score: number; text: string }>(
  candidates: T[],
  queryText: string,
  limit: number,
): Array<T & { matchType: 'vector' | 'hybrid' }> {
  const queryTokens = keywordTokens(queryText)
  if (queryTokens.length === 0 || candidates.length === 0) {
    return candidates.slice(0, limit).map((c) => ({ ...c, matchType: 'vector' as const }))
  }

  const scored = candidates.map((c) => {
    const matched = queryTokens.filter((t) => tokenMatches(t, c.text)).length
    const keywordScore = matched / queryTokens.length
    return { hit: c, keywordScore, combined: c.score + KEYWORD_BOOST_WEIGHT * keywordScore }
  })
  scored.sort((a, b) => b.combined - a.combined)

  return scored.slice(0, limit).map((s) => ({ ...s.hit, matchType: s.keywordScore > 0 ? ('hybrid' as const) : ('vector' as const) }))
}

/** How much a passage of the chosen state's documents is lifted when
 * ranking by meaning. multilingual-e5-large puts relevant passages within
 * about 0.06 of each other, so 0.03 puts the state's ahead of a national
 * passage that is about as close, not ahead of a clearly better one. */
const STATE_BOOST = Number(process.env.RAG_STATE_BOOST ?? 0.03)

/** rerankByKeyword with the scope's preferred documents lifted by
 * STATE_BOOST. The scores returned are the real ones. */
export function rerankInScope<T extends { score: number; text: string; path: string }>(
  candidates: T[],
  queryText: string,
  limit: number,
  scope?: SearchScope,
): Array<T & { matchType: 'vector' | 'hybrid' }> {
  if (!scope?.preferred.size) return rerankByKeyword(candidates, queryText, limit)
  // The real score travels as a field and is put back afterwards.
  const lifted = candidates.map((c) => ({ ...c, realScore: c.score, score: c.score + (scope.preferred.has(c.path) ? STATE_BOOST : 0) }))
  return rerankByKeyword(lifted, queryText, limit).map(({ realScore, ...h }) => ({ ...h, score: realScore } as unknown as T & { matchType: 'vector' | 'hybrid' }))
}

/**
 * Vector search, then re-ranked with a keyword-overlap boost.
 *
 * Qdrant's MatchText filter is a boolean AND-gate, not a blended score, and
 * genuine fused ranking (sparse + dense vectors, RRF) needs new point fields
 * and a BM25 embedder — a real re-index, not a tweak. This is the lighter
 * fix for the documented problem (paraphrases ranking below exact-keyword
 * near-misses, since bge-small-en-v1.5's relevant/irrelevant score ranges
 * overlap): fetch a larger vector-scored candidate pool (still MIN_SCORE-
 * filtered — that junk filter is unchanged), boost candidates that share
 * query keywords, re-sort, and return `limit`.
 */
export async function searchChunksHybrid(
  organizationId: string,
  vector: number[],
  queryText: string,
  limit = 8,
  collection: string = COLLECTION,
  scope?: SearchScope,
  /** The question's reranker budget (lib/rag/rescue.ts), shared by all its searches. */
  rescue: RescueContext = newRescueContext(),
): Promise<HybridChunkSearchHit[]> {
  const hybrid = await searchWithRagCore(organizationId, queryText, limit, collection, scope?.paths)
  if (hybrid) return hybrid.map((h) => ({ ...h, matchType: 'hybrid' as const }))
  const candidates = await searchChunks(organizationId, vector, limit * 4, collection, MIN_SCORE, scope?.paths)
  trace('unconstrained.candidates', { hits: candidates, minScore: MIN_SCORE })
  const ordered = await rerankFirst(queryText, candidates, (h) => passageKey(h.server, h.path, h.chunkIndex), (others) => rerankInScope(others, queryText, others.length, scope), undefined, rescue,
    // The chosen state's own passages, then documents in force, before others the reranker finds relevant.
    (h) => (scope?.preferred.has(h.path) ? 2 : 0) + (documentPriority(h.fileName) > 1 ? 1 : 0))
  trace('unconstrained.ordered', { hits: ordered.slice(0, limit) })
  return ordered.slice(0, limit).map((h) => ({ ...h, matchType: ('matchType' in h ? h.matchType : 'vector') as 'vector' | 'hybrid' }))
}

// ── Hybrid path (lib/rag/hybrid.ts, RAG_HYBRID=1) ─────────────────────────────

export interface RerankedChunkSearchHit extends ChunkSearchHit {
  /** bge-reranker-v2-m3 score (0-1), null when the reranker did not score it. */
  rerankScore: number | null
}

const sparseReady = new Map<string, Promise<boolean>>()
/** Whether a collection has the "bm25" sparse vector the hybrid path needs (cached). */
function hasSparseVector(collection: string): Promise<boolean> {
  let p = sparseReady.get(collection)
  if (!p) {
    p = getClient().getCollection(collection)
      .then((info) => !!(info as { config?: { params?: { sparse_vectors?: Record<string, unknown> } } }).config?.params?.sparse_vectors?.bm25)
      .catch(() => { sparseReady.delete(collection); return false })
    sparseReady.set(collection, p)
  }
  return p
}

function hybridDeps(organizationId: string, collection: string, paths?: string[]): HybridDeps {
  const filter = { must: [
    { key: 'organizationId', match: { value: organizationId } },
    ...(paths ? [{ key: 'path', match: { any: paths } }] : []),
  ] }
  return {
    core: httpRagCore,
    embed: embedQueries,
    async search(requests, limit) {
      const res = await withCollection(collection, () => getClient().queryBatch(collection, {
        searches: requests.map((r) => 'dense' in r
          ? { query: r.dense, filter, limit, with_payload: true }
          : { query: r.sparse, using: 'bm25', filter, limit, with_payload: true }),
      }))
      return res.map((batch, i) => batch.points.flatMap((p) => {
        const pl = guardPayload(p.payload as unknown as ChunkPayload)
        if (!pl) return []
        return [{ id: String(p.id), text: pl.text, payload: pl, ...('dense' in requests[i]! ? { dense: p.score } : {}) }]
      }))
    },
    async denseScores(vector, ids) {
      const res = await withCollection(collection, () => getClient().query(collection, {
        query: vector, limit: ids.length, with_payload: false,
        filter: { must: [...filter.must, { has_id: ids }] },
      }))
      return new Map(res.points.map((p) => [String(p.id), p.score]))
    },
  }
}

/**
 * The hybrid search (variants, dense + BM25, RRF, rerank), or null when it is
 * off (RAG_HYBRID unset), the collection has no BM25 vectors, or rag-core is
 * unavailable: the caller then runs today's dense search (fail soft).
 */
export async function searchWithRagCore(
  organizationId: string,
  queryText: string,
  limit: number,
  collection: string,
  paths?: string[],
): Promise<RerankedChunkSearchHit[] | null> {
  if (!hybridEnabled()) return null
  if (paths && paths.length === 0) return []
  try {
    await ensureCollection(collection)
    if (!(await hasSparseVector(collection))) return null
    const r = await hybridSearch(queryText, limit, hybridDeps(organizationId, collection, paths))
    return r.hits.map((h) => ({ ...(h.payload as ChunkPayload), score: h.score, rerankScore: h.rerankScore }))
  } catch (e) {
    if (e instanceof SearchIndexUnavailableError) throw e // the index itself is down: not a rag-core problem
    console.warn('[hybrid] falling back to dense search:', e instanceof RagCoreUnavailableError ? e.message : (e as Error).message)
    return null
  }
}

export interface ConstrainedSearchHit extends HybridChunkSearchHit {
  /** The table row / figure that made the passage apply (e.g. "> 1200 ... 1.25 2.0"). */
  matchedRow?: string
  /** The clause the row is in, e.g. "3.2.4.1 Residential – Plotted Development". */
  section?: string
  /** The row read against its column labels, e.g. "Front 3 m, Rear 1.5 m, Side-1 0 m, Side-2 0 m". */
  values?: string
  /** RC3: no pattern matched it; the reranker found it relevant (lib/rag/rescue.ts). */
  rescued?: boolean
}

export interface ConstrainedSearchResult {
  hits: ConstrainedSearchHit[]
  constraints: QueryConstraints
  /** False when no passage met every part of the question: `hits` are then
   * the closest passages by meaning, and the caller must say so. With
   * several topics: false when a topic got no row (see missingTopics). */
  allMatched: boolean
  /** RC3: some hits are the reranker's (ConstrainedSearchHit.rescued). Alone (no row
   * matched), allMatched is false: they are the closest passages, not a match. */
  rescued?: boolean
  /** A question with several topics: those no row was found for (the hits answer the others). */
  missingTopics?: QueryConstraints['topics']
  /** Gap C8 (hybrid path only): why nothing is returned for this language,
   * or a caution for a best-effort language. Shown to the user as is. */
  languageNotice?: string
}

/** Gap C8 language tiers, applied on the hybrid path (RAG_HYBRID=1) only. */
function withLanguageTier(result: ConstrainedSearchResult, queryText: string): ConstrainedSearchResult {
  if (!hybridEnabled()) return result
  const d = languageDecision(queryText, result.hits)
  if (d.abstain) return { hits: [], constraints: result.constraints, allMatched: false, languageNotice: d.abstain }
  return d.note ? { ...result, languageNotice: d.note } : result
}

/** How far below MIN_SCORE the candidate pool reaches when the question is
 * constrained. The topic + area checks are a much stronger relevance test
 * than the score floor, and the passage that actually applies (a table row)
 * often scores a little lower than prose that merely talks about the topic. */
const CONSTRAINED_POOL_MARGIN = Number(process.env.RAG_CONSTRAINED_MARGIN ?? 0.04)
const CONSTRAINED_POOL_SIZE = 200

/** Passages read before a hit for its table's heading. Two: a long table
 * (setbacks by building height runs over three passages) has its heading two
 * passages up. */
const CONTEXT_PASSAGES = 2
/** Hits (best first) whose NEXT passage is also read: a table that starts
 * in a hit often has the asked row in the next passage ("Office Buildings"
 * in the parking table), which may not score into the pool itself. */
const FOLLOWING_FOR_TOP = 60

const passageKey = (server: string, path: string, chunkIndex: number) => `${server}\u0000${path}\u0000${chunkIndex}`

/**
 * The passages around each hit in the same document. A table often starts
 * in one passage and continues in the next; its heading (which use, which
 * topic, which column holds the plot area) is then only in an earlier one,
 * and its other rows in a later one. Point ids are deterministic, so they
 * are fetched by id in one request (an id past the end of a document simply
 * returns nothing). Best effort: on failure hits are matched on their own text.
 */
async function neighbourPassages(
  organizationId: string,
  hits: ChunkSearchHit[],
  collection: string,
): Promise<Map<string, ChunkPayload>> {
  const out = new Map<string, ChunkPayload>()
  const ids = new Set<string>()
  hits.forEach((h, i) => {
    for (let b = 1; b <= CONTEXT_PASSAGES && h.chunkIndex - b >= 0; b++) ids.add(pointId(organizationId, h.server, h.path, h.chunkIndex - b))
    if (i < FOLLOWING_FOR_TOP) ids.add(pointId(organizationId, h.server, h.path, h.chunkIndex + 1))
  })
  if (!ids.size) return out
  try {
    const pts = await withCollection(collection, () => getClient().retrieve(collection, { ids: [...ids], with_payload: true, with_vector: false }))
    for (const p of pts) {
      const pl = guardPayload(p.payload as unknown as ChunkPayload)
      if (pl) out.set(passageKey(pl.server, pl.path, pl.chunkIndex), pl)
    }
  } catch (e) {
    console.warn('[rag] previous passages not fetched:', (e as Error).message)
  }
  return out
}

/**
 * Search where every part of the question must hold for the SAME table row:
 * the regulation topics it names (FAR, setback, ...), the use (residential,
 * commercial, ...) and the plot area / building height / road width it gives.
 * See lib/rag/query-match.ts. Questions without such parts behave exactly like
 * searchChunksHybrid.
 */
export async function searchChunksConstrained(
  organizationId: string,
  vector: number[],
  queryText: string,
  limit = 8,
  collection: string = COLLECTION,
  /** Only these documents, the preferred ones first (the Bylaws tab's State). */
  scope?: SearchScope,
  /** Each document's year (lib/rag/years.ts): between matches that are
   * otherwise equal, the newer document's goes first. */
  years?: Map<string, number>,
  /** The question's reranker budget (lib/rag/rescue.ts): one per question, shared by its passes. */
  rescue: RescueContext = newRescueContext(),
): Promise<ConstrainedSearchResult> {
  return withLanguageTier(await searchConstrainedInner(organizationId, vector, queryText, limit, collection, scope, years, rescue), queryText)
}

/** Passages the hybrid path adds to a constrained search's pool (its whole reranked list). */
const HYBRID_POOL = 40

async function searchConstrainedInner(
  organizationId: string,
  vector: number[],
  queryText: string,
  limit: number,
  collection: string,
  scope: SearchScope | undefined,
  years: Map<string, number> | undefined,
  rescue: RescueContext,
): Promise<ConstrainedSearchResult> {
  const constraints = analyzeQuery(queryText)
  trace('constrained.constraints', { constraints, constrained: isConstrained(constraints), scopeSize: scope?.paths.length ?? null, preferred: scope?.preferred.size ?? null })
  if (!isConstrained(constraints)) {
    return { hits: await searchChunksHybrid(organizationId, vector, queryText, limit, collection, scope, rescue), constraints, allMatched: true }
  }
  const floor = MIN_SCORE - CONSTRAINED_POOL_MARGIN
  // Of two equally scored copies of a passage (RC9), the chosen state's own
  // document, then one in force, then the newer one is kept.
  const own = (h: ChunkSearchHit) => Number(!!scope?.preferred.has(h.path))
  const year = (h: ChunkSearchHit) => years?.get(h.path) ?? 0
  const prefer: CopyPreference<ChunkSearchHit> = (a, b) => own(a) - own(b) || defaultCopyPreference(a, b) || year(a) - year(b)
  // Hybrid path (RAG_HYBRID=1): cross-language and keyword candidates join the
  // pool; the row matching below stays the relevance test. null = off or down.
  const [first, hybrid] = await Promise.all([
    searchChunks(organizationId, vector, CONSTRAINED_POOL_SIZE, collection, floor, scope?.paths, prefer),
    searchWithRagCore(organizationId, queryText, HYBRID_POOL, collection, scope?.paths),
  ])
  let pool = first
  const merge = (more: ChunkSearchHit[]) => {
    const byKey = new Map(pool.map((h) => [passageKey(h.server, h.path, h.chunkIndex), h]))
    for (const h of more) {
      const k = passageKey(h.server, h.path, h.chunkIndex)
      const had = byKey.get(k)
      if (!had || had.score < h.score) byKey.set(k, h)
    }
    pool = [...byKey.values()].sort((a, b) => b.score - a.score)
  }
  if (hybrid) {
    merge(hybrid)
    // The hybrid search already reranked these: rescue reuses the scores.
    for (const h of hybrid) {
      const k = passageKey(h.server, h.path, h.chunkIndex)
      if (typeof h.rerankScore === 'number' && !rescue.scores.has(k)) rescue.scores.set(k, h.rerankScore)
    }
  }
  // With a state chosen, its own bylaws are searched on their own too. They
  // are a few hundred passages against thousands of NBC and BIS ones, and an
  // English question scores their Hindi tables low: MDDA's commercial
  // setback table ranked 116th-558th of 6,371 for "setbacks on an 800 sqm
  // plot", outside the pool, so the row was never matched (bylaws pressure
  // test, Nov 2026). The row match is the relevance test that counts.
  // Skipped when the scope is the state's own documents only (stateScope):
  // the first search already was this one.
  if (scope?.preferred.size && scope.preferred.size < scope.paths.length) {
    try {
      merge(await searchChunks(organizationId, vector, CONSTRAINED_POOL_SIZE, collection, floor, [...scope.preferred], prefer))
    } catch (e) {
      console.warn('[rag] state re-search failed:', (e as Error).message)
    }
  }
  // A question in one language scores table passages in the other lower, so
  // the tables that answer it can miss the pool. Search again with the same
  // parts in the other language ("FAR for a 500 sq m plot" / "आवासीय
  // भूखण्ड 500 वर्गमीटर एफ0ए0आर0") and merge, keeping each passage's better score.
  try {
    const other = /\p{Script=Devanagari}/u.test(queryText) ? describeConstraints(constraints) : describeConstraintsHindi(constraints)
    if (other) merge(await searchChunks(organizationId, await embedQuery(other), CONSTRAINED_POOL_SIZE, collection, floor, scope?.paths, prefer))
  } catch (e) {
    console.warn('[rag] other-language re-search failed:', (e as Error).message)
  }
  // A question naming several topics ("FAR, setbacks and coverage for a 200
  // sq m residential plot") is answered by several tables: MDDA gives FAR and
  // coverage in one table and setbacks in another, so no single row holds
  // all three. Each topic is matched on its own (below), and searched on its
  // own too, in both languages, so each topic's table reaches the pool.
  const topicSets = constraints.topics.length > 1
    ? constraints.topics.map((topic) => ({ ...constraints, topics: [topic] }))
    : [constraints]
  if (topicSets.length > 1) {
    await Promise.all(topicSets.flatMap((sub) => [describeConstraints(sub), describeConstraintsHindi(sub)]).filter(Boolean).map(async (text) => {
      try {
        merge(await searchChunks(organizationId, await embedQuery(text), CONSTRAINED_POOL_SIZE, collection, floor, scope?.paths, prefer))
      } catch (e) {
        console.warn('[rag] per-topic re-search failed:', (e as Error).message)
      }
    }))
  }
  trace('constrained.pool', { hits: pool, floor })
  const candidates = pool.filter((h) => mightMatch(h.text, constraints))
  trace('constrained.candidates', { hits: candidates })
  const around = await neighbourPassages(organizationId, candidates, collection)
  // Every passage the patterns matched, kept or filtered out on purpose, and
  // whether model documents were hidden: a rescue never brings them back.
  const matchedKeys = new Set<string>()
  let hideModels = false
  type Passing = ChunkSearchHit & { order: number; tieBreak: number; useScore: number; quality: number; matchedRow?: string; section?: string; values?: string }
  /** The passages with a row (or section) meeting every part of `c`, best first, each row once. */
  const matchesFor = (c: QueryConstraints): Passing[] => {
    const passing: Passing[] = []
    for (const hit of candidates) {
      const prev: ChunkPayload[] = []
      for (let b = CONTEXT_PASSAGES; b >= 1; b--) {
        const p = around.get(passageKey(hit.server, hit.path, hit.chunkIndex - b))
        if (p) prev.push(p)
      }
      const next = around.get(passageKey(hit.server, hit.path, hit.chunkIndex + 1))
      const m = matchPassage(hit.text, c, prev.map((p) => p.text), next?.text ?? '')
      if (!m) continue
      // The row is in another passage of the same table: show that passage,
      // which has the row, with this hit's score.
      const shown = !m.shift ? hit : m.shift > 0 ? next ?? hit : prev[prev.length + m.shift] ?? hit
      matchedKeys.add(passageKey(hit.server, hit.path, hit.chunkIndex))
      matchedKeys.add(passageKey(shown.server, shown.path, shown.chunkIndex))
      passing.push({ ...hit, ...shown, score: hit.score, order: rank(m), tieBreak: m.tieBreak ?? 0, useScore: m.useScore, quality: m.quality, matchedRow: m.row, section: m.section, values: m.values })
    }
    trace('constrained.passing', { topics: c.topics, hits: passing })
    if (passing.length === 0) return []
    // The best kind of match first (the asked use, then an exact table row,
    // then a residential table when no use was asked), then meaning +
    // keywords. With a state chosen, its passages go ahead of national ones
    // that match the asked use no better, when they give a figure (a table
    // row or a figure in the text): a passage that only names the topic, or
    // is under another use, never pushes the national row that answers down.
    const ranked = rerankByKeyword(passing, queryText, passing.length)
    const own = (h: { path: string; quality: number }) => (scope?.preferred.has(h.path) && h.quality >= 2 ? 1 : 0)
    // Newer first only when both years are known: an undated document is
    // never put behind (or ahead of) a dated one for its date.
    const newer = (a: { path: string }, b: { path: string }) => {
      const ya = years?.get(a.path), yb = years?.get(b.path)
      return ya && yb ? yb - ya : 0
    }
    ranked.sort((a, b) => b.useScore - a.useScore || own(b) - own(a) || b.order - a.order || documentPriority(b.fileName) - documentPriority(a.fileName) || newer(a, b) || a.tieBreak - b.tieBreak)
    // The same row is often in two passages (overlap, or a table split
    // across them): show it once.
    const seen = new Set<string>()
    // When the chosen state's own bylaws give the row for the use asked, model
    // documents (the BIS model regulations, model bye-laws, guides, reference
    // books: documentPriority <= 1) are not shown. They are not in force, and
    // with them in the passages the model answered an 800 sq m commercial
    // question from the BIS table instead of MDDA's.
    // Only a document in force counts (documentPriority > 1): a draft or a
    // model in the state's folder answering does not hide the others.
    const stateAnswers = ranked.some((h) => scope?.preferred.has(h.path) && documentPriority(h.fileName) > 1 && (h.quality === 3 || !!h.values) && h.useScore >= Math.max(...ranked.map((x) => x.useScore)))
    // The question named a use and a table row for it was found: rows of
    // tables for other uses are not shown. With MDDA's ropeway-building table
    // ("1200-1500: Front 6.0 m ...") beside the commercial one, an office
    // question on a 1200 sq m plot was answered from the ropeway row.
    const useRow = c.uses.length > 0 && ranked.some((h) => h.quality === 3 && h.useScore === 2)
    if (stateAnswers) hideModels = true
    const dropped: Array<{ hit: Passing; why: string }> = []
    const kept = ranked.filter((h) => {
      if (stateAnswers && documentPriority(h.fileName) <= 1) { dropped.push({ hit: h, why: 'model-hidden' }); return false }
      if (useRow && h.quality === 3 && h.useScore < 2) { dropped.push({ hit: h, why: 'other-use-row' }); return false }
      const key = h.matchedRow ? `${h.fileName}\u0000${h.matchedRow.replace(/\s+/g, ' ').toLowerCase()}` : `${h.path}\u0000${h.chunkIndex}`
      if (seen.has(key)) { dropped.push({ hit: h, why: 'same-row' }); return false }
      seen.add(key)
      return true
    })
    trace('constrained.filtered', { topics: c.topics, ranked, hits: kept, dropped: dropped.map((d) => ({ ...d.hit, why: d.why })), stateAnswers, useRow })
    return kept
  }

  const perTopic = topicSets.map(matchesFor)
  const found = perTopic.filter((list) => list.length > 0)
  if (found.length > 0) {
    // One topic: its list. Several: each topic's best row in turn (FAR,
    // setback, coverage, then each one's second, ...), each passage once,
    // so every topic asked is answered. Room for three rows per topic.
    const max = topicSets.length > 1 ? Math.max(limit, Math.min(12, 3 * topicSets.length)) : limit
    const taken = new Set<string>()
    const merged: Passing[] = []
    for (let i = 0; merged.length < max && found.some((list) => i < list.length); i++) {
      for (const list of found) {
        const h = list[i]
        if (!h || merged.length >= max) continue
        const key = passageKey(h.server, h.path, h.chunkIndex)
        if (taken.has(key)) continue
        taken.add(key)
        merged.push(h)
      }
    }
    const missing = topicSets.length > 1 ? constraints.topics.filter((_, i) => perTopic[i]!.length === 0) : []
    // RC3: passages the patterns dropped but the reranker finds relevant
    // (a prose clause beside the matched table rows) go after the rows.
    const keyOf = (h: ChunkSearchHit) => passageKey(h.server, h.path, h.chunkIndex)
    const eligible = rescuePool(pool, keyOf, { matched: matchedKeys, hideModels })
    const rescued = merged.length < max ? (await rerankRescue(queryText, eligible, keyOf, taken, undefined, rescue)).slice(0, max - merged.length) : []
    trace('constrained.merged', { hits: merged, max, rescued, missing })
    return {
      hits: [
        ...merged.map(({ order: _o, tieBreak: _t, useScore: _u, quality: _q, ...h }) => ({ ...h, matchType: 'hybrid' as const })),
        ...asRescuedHits(rescued),
      ],
      constraints,
      allMatched: missing.length === 0,
      ...(rescued.length ? { rescued: true } : {}),
      ...(missing.length ? { missingTopics: missing } : {}),
    }
  }
  // RC3: no row met the patterns, but the reranker finds passages relevant:
  // they come first, flagged as the closest passages (never a full match).
  const rescued = await rerankRescue(queryText, pool, (h) => passageKey(h.server, h.path, h.chunkIndex), undefined, undefined, rescue)
  trace('constrained.noRow', { rescued })
  if (rescued.length) return rescuedOnly(rescued, constraints, limit)
  // Nothing meets every part: return the closest passages by meaning (still
  // above the normal floor), flagged so the caller says so instead of
  // presenting them as the answer. On the hybrid path: the reranker's order.
  const closest = hybrid
    ? hybrid.slice(0, limit).map((h) => ({ ...h, matchType: 'hybrid' as const }))
    : rerankInScope(pool.filter((h) => h.score >= MIN_SCORE), queryText, limit, scope)
  trace('constrained.closest', { hits: closest })
  return { hits: closest, constraints, allMatched: false }
}

/**
 * For the deep health check (gap F9): the collection is reachable, set up
 * for the configured embedder, and how many points it holds.
 */
export async function collectionStatus(collection: string): Promise<{ points: number; ms: number }> {
  const t0 = Date.now()
  await ensureCollection(collection)
  const res = await getClient().count(collection, { exact: false })
  return { points: res.count, ms: Date.now() - t0 }
}

/**
 * Every document in a collection for an organisation, with its server, file
 * name and first passage (for the document registry proposer, gap B1).
 * Identity documents are left out, like everywhere else.
 */
export async function listDocuments(organizationId: string, collection: string = COLLECTION): Promise<Array<{ server: string; path: string; fileName: string; head: string }>> {
  const out: Array<{ server: string; path: string; fileName: string; head: string }> = []
  let offset: string | number | undefined
  for (let page = 0; page < 200; page++) {
    const res = await withCollection(collection, () => getClient().scroll(collection, {
      filter: { must: [
        { key: 'organizationId', match: { value: organizationId } },
        { key: 'chunkIndex', match: { value: 0 } },
      ] },
      with_payload: ['server', 'path', 'fileName', 'text'],
      with_vector: false,
      limit: 250,
      ...(offset !== undefined ? { offset } : {}),
    }))
    for (const p of res.points) {
      const pl = guardPayload(p.payload as unknown as ChunkPayload)
      if (pl) out.push({ server: pl.server, path: pl.path, fileName: pl.fileName, head: pl.text.slice(0, 1500) })
    }
    const next = res.next_page_offset
    if (next === null || next === undefined || typeof next === 'object') break
    offset = next
  }
  return out
}
