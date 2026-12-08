/**
 * Answer feedback (gap G4): thumbs up/down with reason tags on document
 * answers (assistant and Bylaws tab), stored in RagFeedback against the
 * question's RagQueryLog row. Pure validation and the weekly-review window;
 * storage lives in the routes.
 */
import { maskSensitive } from '@/lib/privacy/sensitive'

export const FEEDBACK_REASONS = ['wrong_figure', 'wrong_state', 'old_document', 'not_found_but_exists', 'other'] as const
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number]

export const REASON_LABELS: Record<FeedbackReason, string> = {
  wrong_figure: 'Wrong figure',
  wrong_state: 'Wrong state',
  old_document: 'Old document',
  not_found_but_exists: 'Said not found, but it exists',
  other: 'Other',
}

export interface FeedbackInput {
  queryLogId: string
  rating: 'up' | 'down'
  reasons: FeedbackReason[]
  comment: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_COMMENT = 1000

/** Validate a feedback body. A thumbs-down needs a reason; "other" needs words. */
export function validateFeedback(body: Record<string, unknown>): { ok: true; value: FeedbackInput } | { ok: false; error: string } {
  const queryLogId = typeof body.queryLogId === 'string' ? body.queryLogId.trim() : ''
  if (!UUID.test(queryLogId)) return { ok: false, error: 'queryLogId is required' }
  const rating = body.rating
  if (rating !== 'up' && rating !== 'down') return { ok: false, error: 'rating must be "up" or "down"' }
  const raw = body.reasons === undefined ? [] : body.reasons
  if (!Array.isArray(raw) || !raw.every((r) => typeof r === 'string')) return { ok: false, error: 'reasons must be a list' }
  const unknown = (raw as string[]).filter((r) => !(FEEDBACK_REASONS as readonly string[]).includes(r))
  if (unknown.length) return { ok: false, error: `Unknown reason: ${unknown.join(', ')}` }
  const reasons = [...new Set(raw as FeedbackReason[])]
  const text = typeof body.comment === 'string' ? body.comment.trim() : ''
  if (text.length > MAX_COMMENT) return { ok: false, error: `Comment must be ${MAX_COMMENT} characters or fewer` }
  if (rating === 'up' && reasons.length) return { ok: false, error: 'Reasons are only for a thumbs down' }
  if (rating === 'down' && reasons.length === 0) return { ok: false, error: 'Pick at least one reason' }
  if (reasons.includes('other') && !text) return { ok: false, error: 'Say what was wrong for "Other"' }
  // Identity numbers typed into a comment are masked before storage (gap A2).
  const comment = text ? maskSensitive(text).text : null
  return { ok: true, value: { queryLogId, rating, reasons, comment } }
}

/** The review window: the last `days` days up to now (default one week). */
export function reviewWindow(daysParam: string | null, now = new Date()): { from: Date; to: Date; days: number } {
  const n = Number(daysParam)
  const days = Number.isInteger(n) && n >= 1 && n <= 366 ? n : 7
  return { from: new Date(now.getTime() - days * 86_400_000), to: now, days }
}
