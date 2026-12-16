/**
 * The prompt text for a state search (lib/rag/answer.ts), in one place so the
 * RAG_STATE_INCLUDES_CENTRAL switch is testable. Off: the state's own
 * documents only (the text is unchanged).
 */
import { stateIncludesCentral } from './regions'

export function stateScopeLine(state: string, includeCentral: boolean = stateIncludesCentral()): string {
  if (includeCentral) {
    return `\nThe user chose the state ${state}: the question is about ${state}, though it may not say so. The passages below are ${state}'s own documents (its bylaws, development authority regulations or government orders) first, then national code passages (the NBC, the Model Building Bye-Laws or another central code), each labelled "central"; no other state's document and no BIS model copy was searched. Name ${state} and the document in the first sentence. ${state}'s documents come first: use a central passage only where the ${state} passages are silent or refer to it (for example "as per NBC Part 4"), say that it is the national code, and never present it as a ${state} rule. Local bylaws apply over the NBC. Never add a figure or rule that is in none of these passages, even one you know.`
  }
  return `\nThe user chose the state ${state}: the question is about ${state}, though it may not say so. Every passage below is from ${state}'s own documents (its bylaws, development authority regulations or government orders); no national code, BIS model or other state's document was searched. Name ${state} and the document in the first sentence. Never add a figure or rule from the NBC, a model regulation or another state, even one you know: only what these ${state} passages print.`
}

export function stateVerifyScopeLine(state: string, includeCentral: boolean = stateIncludesCentral()): string {
  if (includeCentral) return `${state}'s own documents and labelled central (national) passages were searched: the answer must use only them, never another state; a central passage is never presented as ${state}'s rule, and ${state}'s own passages come first.`
  return `Only ${state}'s own documents were searched: the answer must use only them, never the NBC, a model regulation or another state.`
}
