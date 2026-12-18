/**
 * RAG_BIS_NAMED (default off; on = 1): a state search hides the state's BIS
 * model copy (Standardized Development and Building Regulations, 2023) when
 * the state has bylaws of its own. When the question itself names that
 * model ("as per the Standardized Development and Building Regulations 2023
 * for Punjab"), the hidden copy is what was asked for. On: such a question
 * also searches the state's BIS copy, labelled as a model, and the answer is
 * told to say it is a model, not the state's notified rules.
 * Diagnosis 2026-12-18 round 2: 6 of the 33 "not searched" misses.
 */
export function bisNamedOn(): boolean {
  const v = process.env.RAG_BIS_NAMED?.trim().toLowerCase()
  return v === '1' || v === 'true'
}

const NAMES_BIS = /standardi[sz]ed\s+(?:development|building)|\bsdbr\b|\bbis\s+(?:model|standardi[sz]ed|regulations?)\b|\bsp[\s-]*73\b/i

/** The question names the BIS Standardized Development and Building Regulations. */
export function namesBisModel(question: string): boolean {
  return NAMES_BIS.test(question)
}

/** The state's BIS model copies among `paths`. */
export function stateBisCopies(paths: readonly string[], state: string, stateOf: (p: string) => string | null, isModel: (p: string) => boolean): string[] {
  return paths.filter((p) => isModel(p) && stateOf(p) === state)
}
