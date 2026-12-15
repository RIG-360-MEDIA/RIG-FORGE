/**
 * Feedback reasons (gap G4; plan ST0.12.02, RT1-27). No imports: shared by the
 * server (validation) and the client (FeedbackBar, FeedbackReview).
 *
 * V2 (the plan's list) is behind NEXT_PUBLIC_FEEDBACK_REASONS_V2=1, and needs
 * prisma/manual/2026-12-15-rag-feedback-reasons.sql applied first (the
 * RagFeedback CHECK). Off: today's five reasons, unchanged.
 */
export const REASONS_V1 = ['wrong_figure', 'wrong_state', 'old_document', 'not_found_but_exists', 'other'] as const
export const REASONS_V2 = ['wrong_figure', 'old_document', 'not_found_but_exists', 'wrong_state', 'unnecessary_question', 'missing_citation', 'other'] as const

export type FeedbackReason = (typeof REASONS_V2)[number]

export const REASON_LABELS: Record<FeedbackReason, string> = {
  wrong_figure: 'Wrong figure',
  wrong_state: 'Wrong state',
  old_document: 'Old document',
  not_found_but_exists: 'Said not found, but it exists',
  unnecessary_question: 'Asked an unnecessary question',
  missing_citation: 'Missing citation',
  other: 'Other',
}

/** V2 says "Wrong edition" for the same stored key. */
const V2_LABELS: Partial<Record<FeedbackReason, string>> = { old_document: 'Wrong edition' }

export function reasonsV2Enabled(env: Record<string, string | undefined>): boolean {
  return env.NEXT_PUBLIC_FEEDBACK_REASONS_V2?.trim() === '1'
}

/** The reason buttons, in order, with their labels. */
export function reasonOptions(v2: boolean): Array<{ key: FeedbackReason; label: string }> {
  return (v2 ? REASONS_V2 : REASONS_V1).map((key) => ({ key, label: (v2 && V2_LABELS[key]) || REASON_LABELS[key] }))
}

/** A stored reason's label for the review screen (any version). */
export function reasonLabel(key: string): string {
  return (REASON_LABELS as Record<string, string>)[key] ?? key
}
