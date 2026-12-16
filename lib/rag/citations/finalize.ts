/**
 * The page-cited answer or a structured not_found (RAG_CITATIONS=1). Pure: the model's draft and the
 * retrieval go in, the outcome comes out. Never an uncited numeric answer; never a figure the cited
 * passages do not print.
 */
import type { RagPassage } from '../answer'
import { validateCitations } from '../answer-v2/citations'
import { stateOfPath } from '../regions'
import { FIGURE_NOT_FOUND, FIGURE_NOT_FOUND_HI, verifyAnswerNumbers } from '../verify-numbers'
import { buildCitations, type Citation } from './build'
import { citationsOn } from './flag'
import { isNotFoundMarker, notFoundText, type NotFoundReason, type Searched } from './not-found'
import { loadPageMap, type PageMap } from './page-map'

export interface CitationRetrieval {
  query: string
  passages: RagPassage[]
  state?: string
  area?: 'central' | 'all-states'
}

export interface FinalizeInput { question: string; draft: string; retrieval: CitationRetrieval; minScore: number; pageMap: PageMap | null }

export interface CitedAnswer { outcome: 'answered'; text: string; citations: Citation[] }
export interface NotFound { outcome: 'not_found'; reason: NotFoundReason; text: string; suggestion: string | null; searched: Searched }

function searchedOf(r: CitationRetrieval): Searched {
  const documents = [...new Set(r.passages.map((p) => p.fileName))]
  const states = r.state ? [r.state] : [...new Set(r.passages.map((p) => stateOfPath(p.path)).filter((s): s is string => !!s))].sort()
  return { documents, states, scope: r.state ? 'state' : r.area === 'central' ? 'central' : r.area === 'all-states' ? 'all-states' : 'unspecified' }
}

function notFound(i: FinalizeInput, reason: NotFoundReason): NotFound {
  const searched = searchedOf(i.retrieval)
  const { text, suggestion } = notFoundText({ question: i.question, ...searched, stateChosen: i.retrieval.state })
  return { outcome: 'not_found', reason, text, suggestion, searched }
}

export function finalizeCitedAnswer(i: FinalizeInput): CitedAnswer | NotFound {
  const all = i.retrieval.passages
  if (all.length === 0) return notFound(i, 'no_passages')
  // No passage reaches the relevance threshold: nothing to answer from. (A score of 0 marks a passage added
  // beside a hit, such as an amending document; it is judged with the hit it amends, not by the threshold.)
  if (!all.some((p) => p.score >= i.minScore)) return notFound(i, 'below_threshold')
  // A scored passage under the threshold can neither answer nor be cited: it is blanked, keeping [n] positions.
  const usable = all.map((p) => (p.score === 0 || p.score >= i.minScore ? p : { ...p, text: '', matchedRow: undefined, values: undefined }))
  if (isNotFoundMarker(i.draft)) return notFound(i, 'model_not_found')
  const { text, cited } = validateCitations(i.draft, usable.length)
  const live = cited.filter((n) => usable[n - 1]!.text !== '')
  if (live.length === 0) return notFound(i, 'no_citation')
  // Every figure must be printed in the passage its sentence cites; a mismatch is not repaired, it is "not found".
  const { removed } = verifyAnswerNumbers({ answer: text, passages: usable, question: i.question })
  // A sentence the number check already replaced (lib/rag/verify-numbers.ts) is the same failure.
  if (removed.length > 0 || text.includes(FIGURE_NOT_FOUND) || text.includes(FIGURE_NOT_FOUND_HI)) return notFound(i, 'number_mismatch')
  return { outcome: 'answered', text: text.trim(), citations: buildCitations(text, usable, i.pageMap).filter((c) => live.includes(c.n)) }
}

/** The flag gate: null (do nothing, output unchanged) unless RAG_CITATIONS=1. */
export function citedPayload(i: FinalizeInput, env: Record<string, string | undefined> = process.env): CitedAnswer | NotFound | null {
  if (!citationsOn(env)) return null
  return finalizeCitedAnswer({ ...i, pageMap: i.pageMap ?? loadPageMap(env) })
}
