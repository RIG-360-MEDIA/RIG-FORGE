/**
 * RAG_MATCHER_MIX_PLAIN (default 0 = off): when a constrained question (one
 * with a number: plot size, height, road width) finds matching table rows,
 * only those rows used to be shown. Any answer that is a sentence, a note or a
 * proviso was dropped even when the plain search ranked it first.
 *
 * With RAG_MATCHER_MIX_PLAIN=N the first N matched rows stay on top and the
 * remaining slots are filled from the plain (hybrid, reranked) search order,
 * then any further matched rows. Diagnosis 2026-12-18 (913 questions, live
 * index): N=4 raised the questions whose right passage was shown from 410 to
 * 550 (157 gained, 17 lost); every question kind improved.
 */
export function matcherMixKeep(raw: string | undefined = process.env.RAG_MATCHER_MIX_PLAIN): number {
  const n = Number(raw?.trim())
  return Number.isInteger(n) && n > 0 ? n : 0
}

/**
 * The first `keep` matched passages, then the plain-search order, then the
 * rest of the matched passages; each passage once, at most `max`. Inputs are
 * not changed.
 */
export function mixWithPlain<T>(
  matched: readonly T[],
  plain: readonly T[],
  keep: number,
  max: number,
  keyOf: (h: T) => string,
): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const h of [...matched.slice(0, keep), ...plain, ...matched.slice(keep)]) {
    if (out.length >= max) break
    const k = keyOf(h)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(h)
  }
  return out
}
