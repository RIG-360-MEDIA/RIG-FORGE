/**
 * RAG_BYLAWS_PASSAGES (default 8, allowed 4 to 16): how many passages the
 * Bylaws tab retrieves and hands to the answer writer.
 *
 * Diagnosis 2026-12-18 round 2 (913 questions, saved traces, with
 * RAG_MATCHER_MIX_PLAIN and RAG_REGISTRY_SCOPE_ADD on): with 8 passages the
 * right one was often 9th to 12th, behind other matched rows of the same
 * table or other pages of the right document. 12 passages, with
 * RAG_MATCHER_MIX_PLAIN=5, showed the right passage for 600 against 538
 * (same counting). Re-ordering the rows by meaning was worse (522 to 531).
 */
export const BYLAWS_PASSAGES_MIN = 4
export const BYLAWS_PASSAGES_MAX = 16

export function bylawsPassageLimit(): number {
  const n = Number(process.env.RAG_BYLAWS_PASSAGES ?? 8)
  return Number.isInteger(n) && n >= BYLAWS_PASSAGES_MIN && n <= BYLAWS_PASSAGES_MAX ? n : 8
}
