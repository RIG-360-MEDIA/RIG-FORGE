/**
 * F-06 (RC-A1): once any passage satisfies every part of a constrained
 * question, only matched table rows used to be returned, dropping prose
 * clauses, notes and provisos that answer it. Behind RAG_MATCHER_KEEP_PROSE=1
 * the best dense-ranked prose passages are kept after the matched rows.
 */

/** Prose passages kept beside matched rows. */
export const KEEP_PROSE_MAX = 2

export function keepProseOn(raw: string | undefined = process.env.RAG_MATCHER_KEEP_PROSE): boolean {
  return raw?.trim() === '1'
}

/**
 * Prose candidates: topic-matched passages with NO table-row structure, and
 * not from a document the matcher hid (model documents when the state's own
 * bylaws answer). A table row that failed matchPassage (wrong band, wrong
 * use) is never promoted here.
 */
export function selectProseCandidates<T extends { fileName: string }>(
  candidates: readonly T[],
  opts: { hasRows: (text: string) => boolean; hideModelDocs: boolean; priorityOf: (fileName: string) => number },
  textOf: (h: T) => string,
): T[] {
  return candidates.filter((h) => !opts.hasRows(textOf(h)) && !(opts.hideModelDocs && opts.priorityOf(h.fileName) <= 1))
}

/**
 * Matched rows first (their order kept), then up to KEEP_PROSE_MAX prose
 * passages by descending score, never a passage already present. Total never
 * exceeds `limit`; prose only displaces matched rows beyond the first.
 * `prose` must already have passed the topic match (mightMatch).
 */
export function mergeMatchedWithProse<T extends { score: number }>(
  matched: readonly T[],
  prose: readonly T[],
  limit: number,
  keyOf: (h: T) => string,
): T[] {
  const taken = new Set(matched.map(keyOf))
  const extra: T[] = []
  for (const h of [...prose].sort((a, b) => b.score - a.score)) {
    const k = keyOf(h)
    if (taken.has(k)) continue
    taken.add(k)
    extra.push(h)
    if (extra.length >= KEEP_PROSE_MAX) break
  }
  const room = Math.max(0, limit)
  if (extra.length === 0) return matched.slice(0, room)
  const proseSlots = Math.min(extra.length, Math.max(0, room - 1))
  return [...matched.slice(0, room - proseSlots), ...extra.slice(0, proseSlots)]
}
