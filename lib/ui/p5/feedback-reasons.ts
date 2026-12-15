/**
 * The six answer-feedback reasons of plan S5.11. The server currently
 * accepts only the keys in lib/feedback/feedback.ts (a CHECK constraint on
 * RagFeedback.reasons); the others are shown but cannot be submitted until
 * the reason SQL of S7.03 / PR #44 lands, and `submittable` says which.
 */
export interface P5Reason { key: string; label: string; submittable: boolean }

/** Keys the existing /api/assistant/feedback route accepts (kept equal to FEEDBACK_REASONS by a test). */
export const ACCEPTED_REASON_KEYS: readonly string[] = ['wrong_figure', 'wrong_state', 'old_document', 'not_found_but_exists', 'other']

const SIX: Array<[string, string]> = [
  ['wrong_figure', 'Wrong figure'],
  ['wrong_edition', 'Wrong edition'],
  ['missing_case', 'Missing case'],
  ['should_have_asked', 'Should have asked'],
  ['should_not_have_asked', 'Should not have asked'],
  ['not_found_but_exists', 'Not found but exists'],
]

export const P5_REASONS: readonly P5Reason[] = SIX.map(([key, label]) => ({ key, label, submittable: ACCEPTED_REASON_KEYS.includes(key) }))
