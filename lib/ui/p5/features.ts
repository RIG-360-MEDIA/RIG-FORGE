/**
 * Which P5 UI pieces are shown (plan S5.11). Every piece is tied to the P5
 * flag whose output it displays; with no flag data (not loaded, request
 * failed) or every flag off, nothing changes in the UI.
 */
export interface P5ClientFlags {
  RAG_ANSWER_MODES?: boolean
  RAG_CLARIFY_V2?: boolean
  RAG_VERIFY_V2?: boolean
  RAG_CALCULATOR?: boolean
  RAG_HINDI_RENDER?: boolean
}

export interface UiFeatures {
  caseTable: boolean
  clarifyTurn: boolean
  unconfirmedLabel: boolean
  pageLinks: boolean
  feedbackReasons: boolean
}

export const NO_FEATURES: UiFeatures = { caseTable: false, clarifyTurn: false, unconfirmedLabel: false, pageLinks: false, feedbackReasons: false }

export function uiFeatures(flags: P5ClientFlags | null | undefined): UiFeatures {
  if (!flags) return NO_FEATURES
  const modes = flags.RAG_ANSWER_MODES === true
  const clarify = flags.RAG_CLARIFY_V2 === true
  const verify = flags.RAG_VERIFY_V2 === true
  return {
    caseTable: modes,
    clarifyTurn: clarify,
    unconfirmedLabel: verify,
    pageLinks: modes,
    feedbackReasons: modes || clarify || verify,
  }
}
