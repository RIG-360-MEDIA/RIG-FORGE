/**
 * Hybrid retrieval for Hindi / Hinglish / romanised Hindi (gaps C1, C2, C4;
 * plan S2.3.2, S2.4). Behind RAG_HYBRID=1; off by default.
 *
 * 1. Query variants: the original; Devanagari candidates when the question is
 *    romanised Hindi (rag-core /v1/xlit); a glossary expansion (FAR = FSI =
 *    एफ.ए.आर = तल क्षेत्र अनुपात, setback = सेटबैक, coverage = भू-आच्छादन);
 *    the question's parts restated in English and Hindi (query-match's
 *    describeConstraints), shared by every language version of a question. R01 rec. 2: multi-variant retrieval fused by RRF.
 * 2. Per variant: dense (e5, as today) and BM25 sparse (rag-core /v1/sparse
 *    with an Indic-aware tokenizer) in one Qdrant query batch.
 * 3. Reciprocal rank fusion over all lists (Cormack et al. 2009; k = 60).
 * 4. Rerank the fused top 40 with bge-reranker-v2-m3 (rag-core /v1/rerank);
 *    return the top 8.
 *
 * Fail soft: if rag-core cannot be reached, hybridSearch throws
 * RagCoreUnavailableError and the caller runs today's dense search; if only
 * the reranker fails, the fused order is used. rag-core failures pause it for
 * a minute so a down service costs one timeout, not one per search.
 */
import { describeConstraints, describeConstraintsHindi, analyzeQuery, isConstrained } from './query-match'

export function hybridEnabled(): boolean {
  return process.env.RAG_HYBRID?.trim() === '1'
}

// ── rag-core client ──────────────────────────────────────────────────────────

export class RagCoreUnavailableError extends Error {
  constructor(reason: string) {
    super(`rag-core unavailable: ${reason}`)
    this.name = 'RagCoreUnavailableError'
  }
}

/** rag-core base URL: RAG_CORE_URL, else the NAS connector's /rag pass-through. */
export function ragCoreBase(): string | null {
  const explicit = process.env.RAG_CORE_URL?.trim().replace(/\/$/, '')
  if (explicit) return explicit
  const nas = process.env.TRIJYA_NAS_BASE_URL?.trim().replace(/\/$/, '')
  return nas ? `${nas}/rag` : null
}

function ragCoreHeaders(): Record<string, string> {
  const id = process.env.CF_ACCESS_CLIENT_ID?.trim()
  const secret = process.env.CF_ACCESS_CLIENT_SECRET?.trim()
  return { 'Content-Type': 'application/json', ...(id && secret ? { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret } : {}) }
}

const PAUSE_MS = 60_000
let pausedUntil = 0
export function resetRagCorePause(): void {
  pausedUntil = 0
}

export interface RagCore {
  sparse(texts: string[]): Promise<SparseVector[]>
  xlit(text: string, k: number): Promise<string[]>
  /** requireGpu: rag-core answers 503 at once instead of scoring on the CPU (RAG_RERANK_REQUIRE_GPU). */
  rerank(query: string, passages: string[], opts?: { requireGpu?: boolean }): Promise<Array<number | null>>
}

export interface SparseVector {
  indices: number[]
  values: number[]
}

/** `pauses`: whether a failure here pauses rag-core. The reranker's does not:
 * it is optional (fused order is used), and a slow first load must not take
 * the sparse and transliteration calls down with it. */
async function post<T>(path: string, body: unknown, timeoutMs: number, pauses = true): Promise<T> {
  const base = ragCoreBase()
  if (!base) throw new RagCoreUnavailableError('no RAG_CORE_URL or TRIJYA_NAS_BASE_URL')
  if (Date.now() < pausedUntil) throw new RagCoreUnavailableError('paused after a recent failure')
  let res: Response
  try {
    res = await fetch(`${base}${path}`, { method: 'POST', headers: ragCoreHeaders(), body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    if (pauses) pausedUntil = Date.now() + PAUSE_MS
    throw new RagCoreUnavailableError(`${path}: ${e instanceof Error ? e.message : 'request failed'}`)
  }
  if (!res.ok) {
    // 5xx (502 = rag-core down behind the connector) and 404 (the connector
    // has no /rag route: deployed without it) pause; other 4xx are this
    // request's fault.
    if (pauses && (res.status >= 500 || res.status === 404)) pausedUntil = Date.now() + PAUSE_MS
    throw new RagCoreUnavailableError(`${path}: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 120)}`)
  }
  return (await res.json()) as T
}

const TIMEOUT = {
  sparse: Number(process.env.RAG_CORE_TIMEOUT_MS ?? 4000),
  xlit: Number(process.env.RAG_CORE_XLIT_TIMEOUT_MS ?? 4000),
  rerank: Number(process.env.RAG_CORE_RERANK_TIMEOUT_MS ?? 15000),
}

export const httpRagCore: RagCore = {
  async sparse(texts) {
    const r = await post<{ vectors: SparseVector[] }>('/v1/sparse', { texts, kind: 'query' }, TIMEOUT.sparse)
    if (!Array.isArray(r.vectors) || r.vectors.length !== texts.length) throw new RagCoreUnavailableError('/v1/sparse: bad response')
    return r.vectors
  },
  async xlit(text, k) {
    const r = await post<{ candidates?: unknown }>('/v1/xlit', { text, k }, TIMEOUT.xlit)
    return Array.isArray(r.candidates) ? r.candidates.filter((c): c is string => typeof c === 'string') : []
  },
  async rerank(query, passages, opts) {
    const body = opts?.requireGpu ? { query, passages, require_gpu: true } : { query, passages }
    const r = await post<{ scores?: Array<{ score: number } | null> }>('/v1/rerank', body, TIMEOUT.rerank, false)
    if (!Array.isArray(r.scores) || r.scores.length !== passages.length) throw new RagCoreUnavailableError('/v1/rerank: bad response')
    return r.scores.map((s) => (s && typeof s.score === 'number' ? s.score : null))
  },
}

// ── Query variants ───────────────────────────────────────────────────────────

/**
 * Bylaw terms in every script and spelling (plan: glossary table in P1; this
 * is its seed, kept in code until the table is loaded). Forms are matched
 * case-insensitively on whole words after NFC and nukta removal.
 */
export const GLOSSARY: Array<{ concept: string; forms: string[] }> = [
  { concept: 'far', forms: ['FAR', 'F.A.R.', 'FSI', 'F.S.I.', 'floor area ratio', 'floor space index', 'एफ.ए.आर.', 'एफएआर', 'एफ0ए0आर0', 'तल क्षेत्र अनुपात', 'तल क्षेत्रफल अनुपात', 'एफएसआई'] },
  { concept: 'setback', forms: ['setback', 'setbacks', 'set back', 'सेटबैक', 'सेट बैक', 'सैटबैक'] },
  { concept: 'coverage', forms: ['ground coverage', 'coverage', 'भू-आच्छादन', 'भू आच्छादन', 'भूआच्छादन', 'आच्छादन'] },
  { concept: 'height', forms: ['building height', 'height', 'ऊंचाई', 'ऊँचाई', 'भवन की ऊंचाई'] },
  { concept: 'parking', forms: ['parking', 'पार्किंग', 'वाहन पार्किंग'] },
  { concept: 'residential', forms: ['residential', 'आवासीय'] },
  { concept: 'commercial', forms: ['commercial', 'वाणिज्यिक', 'व्यावसायिक'] },
  { concept: 'plot', forms: ['plot', 'प्लॉट', 'भूखंड', 'भूखण्ड'] },
]

const fold = (t: string) => t.normalize('NFC').replace(/़/g, '').toLowerCase()

function hasForm(text: string, form: string): boolean {
  const f = fold(form)
  const t = fold(text)
  const at = t.indexOf(f)
  if (at < 0) return false
  // Whole word: the characters around must not be letters or marks ("far" not in "farm").
  const before = t.slice(0, at).match(/[\p{L}\p{M}]$/u)
  const after = t.slice(at + f.length).match(/^[\p{L}\p{M}]/u)
  return !before && !after
}

/** The glossary concepts a question names, and the forms it did not use. */
export function glossaryExpansion(query: string): { concepts: string[]; extra: string[] } {
  const concepts: string[] = []
  const extra: string[] = []
  for (const g of GLOSSARY) {
    if (!g.forms.some((f) => hasForm(query, f))) continue
    concepts.push(g.concept)
    for (const f of g.forms) if (!hasForm(query, f)) extra.push(f)
  }
  return { concepts, extra }
}

export interface QueryVariant {
  kind: 'original' | 'xlit' | 'glossary' | 'restatement'
  text: string
}

const ROMAN_HINT = /\b(hai|hain|ka|ki|ke|ko|me|mein|kya|kitna|kitni|kitne|chahiye|liye|tak|wala|wali|nahi|varg|bhukhand|aawasiya|awasiya)\b/i

/** Latin-only question with romanised Hindi words (rag-core does the full tagging). */
export function looksRomanisedHindi(query: string): boolean {
  if (/\p{Script=Devanagari}/u.test(query)) return false
  const hits = (query.toLowerCase().match(new RegExp(ROMAN_HINT.source, 'gi')) ?? []).length
  return hits >= 1
}

export const MAX_VARIANTS = 6

/** How many parts of a question the parser found (topics, uses, sizes). */
function partCount(c: ReturnType<typeof analyzeQuery>): number {
  return c.topics.length + c.uses.length + [c.area, c.height, c.road].filter((x) => x !== null).length
}

/**
 * Variants to search with, deduplicated, original first.
 *
 * The question's parts (topic, use, plot size) restated in English AND in
 * Hindi are added for every language. They come from the fullest parse among
 * the original and its Devanagari candidates (a romanised question parses
 * only after transliteration). The same question asked in any language then
 * shares these two variants exactly, which is what pulls the result lists
 * together (measured 8 Dec: one-way restatement left Hindi at 1.75 of 8).
 */
export async function buildVariants(query: string, core: Pick<RagCore, 'xlit'>): Promise<QueryVariant[]> {
  const xlit: QueryVariant[] = []
  if (looksRomanisedHindi(query)) {
    try {
      for (const c of (await core.xlit(query, 2)).slice(0, 2)) xlit.push({ kind: 'xlit', text: c })
    } catch (e) {
      console.warn('[hybrid] xlit failed; searching without Devanagari variants:', (e as Error).message)
    }
  }
  const parses = [query, ...xlit.map((v) => v.text)].map(analyzeQuery)
  const best = parses.reduce((a, b) => (partCount(b) > partCount(a) ? b : a))
  const restated: QueryVariant[] = isConstrained(best)
    ? [describeConstraints(best), describeConstraintsHindi(best)].filter(Boolean).map((text) => ({ kind: 'restatement' as const, text }))
    : []
  const g = glossaryExpansion(query)
  const out: QueryVariant[] = [
    { kind: 'original', text: query },
    ...restated,
    ...xlit,
    ...(g.extra.length ? [{ kind: 'glossary' as const, text: `${query} ${g.extra.join(' ')}` }] : []),
  ]
  const seen = new Set<string>()
  return out.filter((v) => {
    const k = fold(v.text).trim()
    if (!k || seen.has(k)) return false
    seen.add(k)
    return true
  }).slice(0, MAX_VARIANTS)
}

/** What the reranker reads as the question: the original, plus the
 * restatements (shared across languages) or, failing those, the first
 * Devanagari candidate of a romanised question. */
export function rerankQuery(query: string, variants: QueryVariant[]): string {
  const restated = variants.filter((v) => v.kind === 'restatement').map((v) => v.text)
  const extra = restated.length ? restated : variants.filter((v) => v.kind === 'xlit').slice(0, 1).map((v) => v.text)
  return [query, ...extra].join(' | ')
}

// ── Fusion ───────────────────────────────────────────────────────────────────

export const RRF_K = Number(process.env.RAG_RRF_K ?? 60)

/** Reciprocal rank fusion: score(d) = sum over lists of 1 / (k + rank), rank from 1. */
export function rrfFuse(lists: Array<Array<string | number>>, k = RRF_K): Array<{ id: string; score: number; lists: number }> {
  const acc = new Map<string, { score: number; lists: number; first: number }>()
  let order = 0
  for (const list of lists) {
    const seen = new Set<string>()
    list.forEach((raw, i) => {
      const id = String(raw)
      if (seen.has(id)) return
      seen.add(id)
      const cur = acc.get(id) ?? { score: 0, lists: 0, first: order++ }
      cur.score += 1 / (k + i + 1)
      cur.lists += 1
      acc.set(id, cur)
    })
  }
  return [...acc.entries()]
    .sort((a, b) => b[1].score - a[1].score || a[1].first - b[1].first)
    .map(([id, v]) => ({ id, score: v.score, lists: v.lists }))
}

// ── Search ───────────────────────────────────────────────────────────────────

export interface Candidate {
  id: string
  /** Cosine score against the original question (dense), when known. */
  dense?: number
  text: string
  payload: unknown
}

/** One search list per (variant x {dense, sparse}); each returns ids best first with payloads. */
export interface HybridDeps {
  core: RagCore
  embed(texts: string[]): Promise<number[][]>
  search(requests: Array<{ dense: number[] } | { sparse: SparseVector }>, limit: number): Promise<Candidate[][]>
  /** Dense scores of the original question for these ids (for callers that threshold on cosine). */
  denseScores(vector: number[], ids: string[]): Promise<Map<string, number>>
}

export const PER_LIST = Number(process.env.RAG_HYBRID_PER_LIST ?? 40)
export const RERANK_TOP = Number(process.env.RAG_RERANK_TOP ?? 40)
/** Reranker (sigmoid) floor below which a passage is dropped. 0 = keep all. */
export const RERANK_MIN = Number(process.env.RAG_RERANK_MIN ?? 0)

export interface HybridHit {
  id: string
  payload: unknown
  text: string
  /** Cosine of the original question (comparable with today's scores). */
  score: number
  rerankScore: number | null
  fusedRank: number
}

export interface HybridResult {
  hits: HybridHit[]
  variants: QueryVariant[]
  reranked: boolean
  ms: { variants: number; search: number; rerank: number }
}

export async function hybridSearch(query: string, limit: number, deps: HybridDeps): Promise<HybridResult> {
  const t0 = Date.now()
  const variants = await buildVariants(query, deps.core)
  const texts = variants.map((v) => v.text)
  // Sparse first: if rag-core is down this throws RagCoreUnavailableError and
  // the caller falls back to the dense path before any other work.
  const [sparse, dense] = await Promise.all([deps.core.sparse(texts), deps.embed(texts)])
  const t1 = Date.now()
  const requests: Array<{ dense: number[] } | { sparse: SparseVector }> = []
  variants.forEach((_, i) => {
    requests.push({ dense: dense[i]! })
    if (sparse[i]!.indices.length) requests.push({ sparse: sparse[i]! })
  })
  const lists = await deps.search(requests, PER_LIST)
  const byId = new Map<string, Candidate>()
  for (const list of lists) for (const c of list) if (!byId.has(c.id)) byId.set(c.id, c)
  // Dense scores of the original question come with its own list (the first).
  const originalDense = new Map((lists[0] ?? []).map((c) => [c.id, c.dense ?? 0]))
  const fused = rrfFuse(lists.map((l) => l.map((c) => c.id))).slice(0, RERANK_TOP)
  const t2 = Date.now()

  let order = fused.map((f, i) => ({ id: f.id, fusedRank: i + 1, rerankScore: null as number | null }))
  let reranked = false
  // RAG_HYBRID_RERANK=0 switches the reranker off (fused order only).
  if (process.env.RAG_HYBRID_RERANK?.trim() !== '0') try {
    const scores = await deps.core.rerank(rerankQuery(query, variants), order.map((o) => byId.get(o.id)!.text))
    order = order.map((o, i) => ({ ...o, rerankScore: scores[i] ?? null }))
    // Scored passages by reranker score; any the reranker skipped (CPU mode) keep fused order after them.
    order.sort((a, b) => (b.rerankScore ?? -1) - (a.rerankScore ?? -1) || a.fusedRank - b.fusedRank)
    reranked = true
    if (RERANK_MIN > 0) order = order.filter((o) => o.rerankScore === null || o.rerankScore >= RERANK_MIN)
  } catch (e) {
    console.warn('[hybrid] rerank failed; using fused order:', (e as Error).message)
  }
  const top = order.slice(0, limit)
  const missing = top.filter((o) => !originalDense.has(o.id)).map((o) => o.id)
  if (missing.length) {
    try {
      for (const [id, s] of await deps.denseScores(dense[0]!, missing)) originalDense.set(id, s)
    } catch (e) {
      console.warn('[hybrid] dense scores not fetched:', (e as Error).message)
    }
  }
  const hits = top.map((o) => {
    const c = byId.get(o.id)!
    return { id: o.id, payload: c.payload, text: c.text, score: originalDense.get(o.id) ?? 0, rerankScore: o.rerankScore, fusedRank: o.fusedRank }
  })
  return { hits, variants, reranked, ms: { variants: t1 - t0, search: t2 - t1, rerank: Date.now() - t2 } }
}
