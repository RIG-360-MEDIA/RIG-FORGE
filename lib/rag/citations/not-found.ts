/** The structured "not found" outcome: what was searched, why nothing is shown, one suggestion. */
import { analyzeQuery } from '../query-match'
import { placeOf } from '../place'

/** What the answering model writes, alone, when the passages do not hold the answer (RAG_CITATIONS prompt contract). */
export const NOT_FOUND_MARKER = 'NOT_FOUND'
/** The marker of the existing prompt; treated the same. */
const LEGACY_MARKER = 'NOT_IN_DOCUMENTS'

/** Appended to the answering prompt when RAG_CITATIONS=1. Model-agnostic: plain instructions, no provider features. */
export const CITATIONS_CONTRACT = [
  '--- CITATION CONTRACT ---',
  'Answer ONLY from the numbered passages above. Put the passage number in square brackets, e.g. [2], after every fact and every figure it supports.',
  'Every figure you write must be printed in a passage you cite; never write a figure no passage prints.',
  `If the passages do not state the answer, reply exactly ${NOT_FOUND_MARKER} and nothing else.`,
].join('\n')

export type NotFoundReason = 'no_passages' | 'below_threshold' | 'number_mismatch' | 'model_not_found' | 'no_citation'

export interface Searched { documents: string[]; states: string[]; scope: 'state' | 'central' | 'all-states' | 'unspecified' }

export function isNotFoundMarker(draft: string): boolean {
  const t = draft.trim().replace(/^[`*"']+|[`*"'.]+$/g, '').trim()
  return t === NOT_FOUND_MARKER || t === LEGACY_MARKER
}

/** The one thing to add to the question: the state, else the use, else the plot size (only what the question lacks). */
export function suggestionFor(question: string, stateChosen?: string): string | null {
  const c = analyzeQuery(question)
  if (!stateChosen && !placeOf(question)) return 'Add the state (or city) to your question, for example "in Uttar Pradesh".'
  if (c.uses.length === 0) return 'Add the use of the building (residential, commercial, hospital, ...).'
  if (c.area === null) return 'Add the plot size, for example "on a 2,000 sq m plot".'
  return null
}

const MAX_LISTED = 6

export function notFoundText(i: { question: string; documents: string[]; states: string[]; scope: Searched['scope']; stateChosen?: string }): { text: string; suggestion: string | null } {
  const suggestion = suggestionFor(i.question, i.stateChosen ?? (i.scope === 'state' ? i.states[0] : undefined))
  const docs = i.documents.length
    ? `Documents checked: ${i.documents.slice(0, MAX_LISTED).join('; ')}${i.documents.length > MAX_LISTED ? `; and ${i.documents.length - MAX_LISTED} more` : ''}.`
    : 'No document had a passage close enough to your question.'
  const where = i.scope === 'central' ? 'Searched: the central (national) codes.'
    : i.states.length ? `States searched: ${i.states.join(', ')}.` : 'Searched: the bylaws in the library.'
  const text = ['I could not find this in the bylaws I searched.', where, docs, suggestion ? `Suggestion: ${suggestion}` : ''].filter(Boolean).join('\n\n')
  return { text, suggestion }
}
