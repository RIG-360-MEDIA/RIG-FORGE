/**
 * Reranker rescue (RC3, 9 Dec 2026).
 *
 * The constrained search keeps a passage only when a row or section meets
 * every part of the question as the hand-written query patterns read it. A
 * clause worded differently from the patterns, or a question about something
 * the patterns do not know (travel distance, occupant load, a slaughter
 * house's distance from an airport), loses every passage that answers it,
 * and the answer becomes "not found": cen01's clause had the best vector
 * score (0.871) and was filtered out. In the 710-item baseline these were
 * a large share of the abstentions.
 *
 * Relevance for those passages is decided by a learned cross-encoder
 * (bge-reranker-v2-m3 on rag-core) instead: the best passages of the pool
 * are scored against the question, and those at or above RAG_RESCUE_MIN are
 * kept. When rows did match, rescued passages are only appended after them,
 * so a precise table row is never pushed down. When rag-core is down, the
 * search behaves as before (nothing rescued).
 *
 * Why a cross-encoder: it reads the question and the passage together and
 * is trained for relevance (Nogueira & Cho 2019, "Passage re-ranking with
 * BERT"; BGE M3 reranker, Chen et al. 2024), where patterns match surface words.
 */
import { httpRagCore, type RagCore } from './hybrid'
import { documentPriority, type QueryConstraints } from './query-match'
import type { ChunkSearchHit, ConstrainedSearchHit, ConstrainedSearchResult } from './qdrant'
import { trace } from './trace'

/** How many of the pool's best passages the reranker reads (CPU: ~5 s for 20). */
export const RESCUE_TOP = Number(process.env.RAG_RESCUE_TOP ?? 20)
/** Reranker score (sigmoid, 0-1) a passage needs to be rescued. */
export const RESCUE_MIN = Number(process.env.RAG_RESCUE_MIN ?? 0.5)

export function rescueEnabled(): boolean {
  return process.env.RAG_RESCUE?.trim() !== '0'
}

/** The passages scoring at least `min`, best first; unscored (null) ones never. */
export function selectRescued<T>(passages: T[], scores: Array<number | null>, min = RESCUE_MIN): Array<T & { rerankScore: number }> {
  return passages
    .map((p, i) => ({ p, s: scores[i] }))
    .filter((x): x is { p: T; s: number } => typeof x.s === 'number' && Number.isFinite(x.s) && x.s >= min)
    .sort((a, b) => b.s - a.s)
    .map((x) => ({ ...x.p, rerankScore: x.s }))
}

/** One question's reranker budget (red team 9 Dec: up to 4 rescues of 15 s each). */
export interface RescueContext {
  /** Epoch ms: no rerank starts after it, and one running is given only the time left. */
  deadline: number
  /** Reranker scores already known for this question, by passage key: from the
   * hybrid search, or an earlier pass (the older-edition search). */
  scores: Map<string, number | null>
}

/** Total reranker time one question may spend on rescue (all passes together). */
export const RESCUE_BUDGET_MS = Number(process.env.RAG_RESCUE_BUDGET_MS ?? 12000)
/** After a reranker failure or timeout, rescue is skipped for this long. */
const RESCUE_PAUSE_MS = Number(process.env.RAG_RESCUE_PAUSE_MS ?? 60000)
/** A rerank is not started with less time than this left. */
const MIN_RERANK_MS = 500
let pausedUntil = 0
/** A healthy rerank of RESCUE_TOP passages takes about 5 s on CPU: a timeout with less time given was the budget's doing. */
const HEALTHY_RERANK_MS = 6000

export function newRescueContext(now = Date.now()): RescueContext {
  return { deadline: now + RESCUE_BUDGET_MS, scores: new Map() }
}

/** Tests only. */
export function _resetRescuePause(): void {
  pausedUntil = 0
}

/** What a rescue must never bring back (red team 9 Dec, MAJOR 1). */
export interface RescueExclusions {
  /** Every passage a row or section of the patterns matched, shown or filtered out on purpose
   * (a row of another use's table, a duplicate row): the patterns already decided on it. */
  matched: Set<string>
  /** The chosen state's documents in force give the row: model documents stay hidden. */
  hideModels: boolean
}

/** The pool passages a rescue may read, best first. */
export function rescuePool<T extends { fileName: string }>(pool: T[], keyOf: (h: T) => string, ex: RescueExclusions): T[] {
  return pool.filter((h) => !ex.matched.has(keyOf(h)) && !(ex.hideModels && documentPriority(h.fileName) <= 1))
}

/**
 * Rescue from `pool` (sorted best first by the search), leaving out the keys
 * in `taken`. Scores known in `ctx` are reused; only the others are sent to
 * the reranker, within the question's deadline. Never throws: a reranker
 * failure rescues nothing, and pauses rescue for a minute.
 */
export async function rerankRescue<T extends { text: string }>(
  query: string,
  pool: T[],
  keyOf: (h: T) => string,
  taken: Set<string> = new Set(),
  core: Pick<RagCore, 'rerank'> = httpRagCore,
  ctx: RescueContext = newRescueContext(),
): Promise<Array<T & { rerankScore: number }>> {
  if (!rescueEnabled()) { trace('rescue', { enabled: false }); return [] }
  const top = pool.filter((h) => !taken.has(keyOf(h))).slice(0, RESCUE_TOP)
  if (!top.length) { trace('rescue', { enabled: true, top: 0 }); return [] }
  let failure: string | null = null
  const pausedAtStart = Date.now() < pausedUntil
  const unknown = top.filter((h) => !ctx.scores.has(keyOf(h)))
  const left = ctx.deadline - Date.now()
  const attempted = !!(unknown.length && Date.now() >= pausedUntil && left >= MIN_RERANK_MS)
  if (unknown.length && Date.now() >= pausedUntil && left >= MIN_RERANK_MS) {
    try {
      const scores = await core.rerank(query, unknown.map((h) => h.text), left)
      unknown.forEach((h, i) => ctx.scores.set(keyOf(h), scores[i] ?? null))
    } catch (e) {
      const msg = (e as Error).message
      // Pause only when rag-core itself is in trouble: not for a 4xx (this
      // request's fault), and not for a timeout the question's own short
      // budget caused (independent review 9 Dec).
      const budgetTimeout = left < HEALTHY_RERANK_MS && /timeout|abort/i.test(msg)
      if (!/HTTP 4\d\d/.test(msg) && !budgetTimeout) pausedUntil = Date.now() + RESCUE_PAUSE_MS
      console.warn('[rag] reranker rescue unavailable:', msg.slice(0, 160))
      failure = msg.slice(0, 160)
    }
  }
  const known = top.filter((h) => ctx.scores.has(keyOf(h)))
  const picked = selectRescued(known, known.map((h) => ctx.scores.get(keyOf(h)) ?? null))
  trace('rescue', { enabled: true, top: top.map((h) => ({ ...h, rerank: ctx.scores.get(keyOf(h)) ?? null })), unknown: unknown.length, pausedAtStart, attempted, leftMs: left, failure, picked: picked.length })
  return picked
}

/**
 * The unconstrained search's order (RC3): a question the patterns read no
 * topic or use in (an aerodrome distance, a travel distance) was ordered by
 * vector score and keywords only, and the clause that answers it fell out of
 * the top 8. The passages the reranker finds relevant go first, best first;
 * `rest` orders the others as before.
 */
export async function rerankFirst<T extends { text: string }>(
  query: string,
  candidates: T[],
  keyOf: (h: T) => string,
  rest: (others: T[]) => T[],
  core: Pick<RagCore, 'rerank'> = httpRagCore,
  ctx: RescueContext = newRescueContext(),
  /** Among the relevant ones, higher goes first (the chosen state's own, in force); ties keep the reranker's order. */
  boost: (h: T) => number = () => 0,
): Promise<T[]> {
  const relevant = await rerankRescue(query, candidates, keyOf, new Set(), core, ctx)
  if (!relevant.length) return rest(candidates)
  const first = new Set(relevant.map(keyOf))
  const ordered = relevant.map((h, i) => ({ h, i, b: boost(h) })).sort((a, b) => b.b - a.b || a.i - b.i).map(({ h }) => h)
  return [...ordered.map(({ rerankScore: _r, ...h }) => h as unknown as T), ...rest(candidates.filter((h) => !first.has(keyOf(h))))]
}

/** Rescued passages as hits: marked, so an answer citing one is always cross-checked. */
export function asRescuedHits(rescued: Array<ChunkSearchHit & { rerankScore: number }>): ConstrainedSearchHit[] {
  return rescued.map(({ rerankScore: _r, ...h }) => ({ ...h, matchType: 'hybrid' as const, rescued: true }))
}

/**
 * No row met the patterns, but the reranker found relevant passages (red
 * team 9 Dec, BLOCKER). Not a full match: older editions are still searched
 * (versions.ts), the answer prompt treats them as the closest passages, and
 * every draft citing them is cross-checked.
 */
export function rescuedOnly(rescued: Array<ChunkSearchHit & { rerankScore: number }>, constraints: QueryConstraints, limit: number): ConstrainedSearchResult {
  return { hits: asRescuedHits(rescued.slice(0, limit)), constraints, allMatched: false, rescued: true }
}
