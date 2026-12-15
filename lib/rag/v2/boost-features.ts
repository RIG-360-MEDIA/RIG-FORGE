/**
 * The matcher as features, never as a drop rule (plan ST1.03.04; RC-A1, the
 * largest single loss: the topic patterns dropped the right passage).
 *
 * analyzeQuery / matchPassage (lib/rag/query-match.ts, unchanged for v1)
 * give per-unit numbers: topic hit, use hit, row match, dimension covered.
 * They feed (a) a small linear boost after the reranker, weight
 * RAG_MATCH_BOOST, default 0 (pure reranker; one BY-DEV sweep chooses), and
 * (b) the coverage signal when the reranker gate is off: with a constrained
 * question, "covered" means some final unit has a matching row, which is
 * v1's allMatched, now without dropping anything. The applicable row,
 * section and values are kept for the prompt as in v1.
 */
import { analyzeQuery, isConstrained, matchPassage, mightMatch, type QueryConstraints } from '../query-match'

export interface MatchFeatures {
  /** The passage names a topic or use the question asks about (mightMatch). */
  topicHit: number
  /** A row or section meets every part of the question (matchPassage non-null). */
  rowMatch: number
  /** matchPassage quality scaled to 0..1 (3 = a table row covering the value). */
  quality: number
  matchedRow?: string
  section?: string
  values?: string
}

export function questionConstraints(question: string): QueryConstraints {
  return analyzeQuery(question)
}

export function matchFeatures(text: string, c: QueryConstraints): MatchFeatures {
  if (!isConstrained(c)) return { topicHit: 0, rowMatch: 0, quality: 0 }
  const hit = matchPassage(text, c)
  return {
    topicHit: mightMatch(text, c) ? 1 : 0,
    rowMatch: hit ? 1 : 0,
    quality: hit ? hit.quality / 3 : 0,
    ...(hit?.row ? { matchedRow: hit.row } : {}),
    ...(hit?.section ? { section: hit.section } : {}),
    ...(hit?.values ? { values: hit.values } : {}),
  }
}

/** The boost added after the reranker: weight x (row match + half a topic hit). */
export function matchBoost(f: MatchFeatures, weight: number): number {
  if (!weight) return 0
  return weight * (f.rowMatch + 0.5 * f.topicHit)
}

/** The parts of a multi-topic question no final unit has a row for (v1 `missing`). */
export function missingTopics(c: QueryConstraints, texts: string[]): QueryConstraints['topics'] {
  if (c.topics.length < 2) return []
  const found = c.topics.filter((t) => texts.some((x) => matchPassage(x, { ...c, topics: [t] }) !== null))
  return found.length ? c.topics.filter((t) => !found.includes(t)) : []
}
