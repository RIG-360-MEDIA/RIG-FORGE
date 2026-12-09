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

/**
 * Rescue from `pool` (sorted best first by the search), leaving out the keys
 * in `taken`. Never throws: a reranker failure rescues nothing.
 */
export async function rerankRescue<T extends { text: string }>(
  query: string,
  pool: T[],
  keyOf: (h: T) => string,
  taken: Set<string> = new Set(),
  core: Pick<RagCore, 'rerank'> = httpRagCore,
): Promise<Array<T & { rerankScore: number }>> {
  if (!rescueEnabled()) return []
  const top = pool.filter((h) => !taken.has(keyOf(h))).slice(0, RESCUE_TOP)
  if (!top.length) return []
  try {
    return selectRescued(top, await core.rerank(query, top.map((h) => h.text)))
  } catch (e) {
    console.warn('[rag] reranker rescue unavailable:', (e as Error).message.slice(0, 160))
    return []
  }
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
): Promise<T[]> {
  const relevant = await rerankRescue(query, candidates, keyOf, new Set(), core)
  if (!relevant.length) return rest(candidates)
  const first = new Set(relevant.map(keyOf))
  return [...relevant.map(({ rerankScore: _r, ...h }) => h as unknown as T), ...rest(candidates.filter((h) => !first.has(keyOf(h))))]
}
