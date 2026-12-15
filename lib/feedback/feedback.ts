/**
 * Answer feedback (gap G4): thumbs up/down with reason tags on document
 * answers (assistant and Bylaws tab), stored in RagFeedback against the
 * question's RagQueryLog row. Pure validation and the weekly-review window;
 * storage lives in the routes.
 */
import { EVAL_HEADERS } from '@/lib/eval-traffic/verify'
import { maskSensitive } from '@/lib/privacy/sensitive'

import { REASONS_V1, REASONS_V2, reasonsV2Enabled, type FeedbackReason } from './reasons'

export { REASON_LABELS, type FeedbackReason } from './reasons'

/** Today's reasons (the default); V2 with NEXT_PUBLIC_FEEDBACK_REASONS_V2=1. */
export const FEEDBACK_REASONS = REASONS_V1

export function feedbackReasons(env: Record<string, string | undefined> = process.env): readonly FeedbackReason[] {
  return reasonsV2Enabled(env) ? REASONS_V2 : REASONS_V1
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
export function validateFeedback(body: Record<string, unknown>, env: Record<string, string | undefined> = process.env): { ok: true; value: FeedbackInput } | { ok: false; error: string } {
  const allowed = feedbackReasons(env) as readonly string[]
  const queryLogId = typeof body.queryLogId === 'string' ? body.queryLogId.trim() : ''
  if (!UUID.test(queryLogId)) return { ok: false, error: 'queryLogId is required' }
  const rating = body.rating
  if (rating !== 'up' && rating !== 'down') return { ok: false, error: 'rating must be "up" or "down"' }
  const raw = body.reasons === undefined ? [] : body.reasons
  if (!Array.isArray(raw) || !raw.every((r) => typeof r === 'string')) return { ok: false, error: 'reasons must be a list' }
  const unknown = (raw as string[]).filter((r) => !allowed.includes(r))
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

/**
 * Signed eval traffic never leaves feedback (plan 03 I-10, ST0.12.02): a
 * request with eval headers, the eval account, or a vote on an eval answer is
 * refused, so eval rows never reach the feedback queue or BY-REAL sampling.
 */
export function feedbackRefusal(opts: {
  headers: { get(name: string): string | null }
  userId: string
  evalAccountId: string | null
  log?: { isEval: boolean } | null
}): { status: number; error: string } | null {
  if (Object.values(EVAL_HEADERS).some((h) => opts.headers.get(h))) return { status: 401, error: 'Eval requests cannot leave feedback' }
  if (opts.evalAccountId && opts.userId === opts.evalAccountId) return { status: 403, error: 'This account cannot leave feedback' }
  if (opts.log?.isEval) return { status: 403, error: 'That answer cannot be rated' }
  return null
}

/** The RagFeedback upsert for a vote: one per user per answer, linked to its query-log row (and so its trace). */
export function feedbackRecord(userId: string, log: { id: string; route: string }, v: FeedbackInput) {
  const route = log.route === 'bylaws_tab' ? 'bylaws_tab' : 'chat_docs'
  const data = { rating: v.rating, reasons: v.reasons, comment: v.comment }
  return {
    where: { userId_queryLogId: { userId, queryLogId: log.id } },
    create: { userId, queryLogId: log.id, route, ...data },
    // A changed vote is reviewed again.
    update: { ...data, reviewStatus: 'open', reviewedAt: null, reviewedBy: null },
  }
}
