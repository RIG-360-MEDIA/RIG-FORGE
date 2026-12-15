import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse, isJsonObject } from '@/lib/api-helpers'
import { authenticateActive } from '@/lib/authz'
import { isMissingTableError } from '@/lib/admin/require-admin'
import { prisma } from '@/lib/db'
import { feedbackRecord, feedbackRefusal, validateFeedback } from '@/lib/feedback/feedback'
import { evalConfigFromEnv } from '@/lib/eval-traffic/verify'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'

// POST /api/assistant/feedback  { queryLogId, rating: up|down, reasons?: [...], comment? }
// Thumbs up/down on a document answer (gap G4), for the assistant and the
// Bylaws tab. Only the person who asked may rate the answer; voting again
// replaces the earlier vote.
export async function POST(request: NextRequest): Promise<NextResponse> {
  const caller = await authenticateActive(request)
  if (!caller) return errorResponse('Authentication required', 401)
  const limited = await rateLimitResponse(caller.userId, 'rag-feedback')
  if (limited) return limited
  const evalAccountId = evalConfigFromEnv().accountUserId
  const refused = feedbackRefusal({ headers: request.headers, userId: caller.userId, evalAccountId })
  if (refused) return errorResponse(refused.error, refused.status)

  let body: unknown
  try { body = await request.json() } catch { return errorResponse('Invalid JSON', 400) }
  if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
  const v = validateFeedback(body)
  if (!v.ok) return errorResponse(v.error, 400)

  try {
    // The caller's own question, in this company (auto-scoped).
    const log = await prisma.ragQueryLog.findFirst({
      where: { id: v.value.queryLogId, userId: caller.userId },
      select: { id: true, route: true, isEval: true },
    })
    if (!log) return errorResponse('That answer was not found', 404)
    const onEval = feedbackRefusal({ headers: request.headers, userId: caller.userId, evalAccountId, log })
    if (onEval) return errorResponse(onEval.error, onEval.status)
    const saved = await prisma.ragFeedback.upsert({
      ...feedbackRecord(caller.userId, log, v.value),
      select: { id: true, rating: true, reasons: true },
    })
    return successResponse(saved)
  } catch (error) {
    if (isMissingTableError(error)) return errorResponse('Feedback is not set up yet', 503)
    console.error('[POST /api/assistant/feedback]', error)
    return errorResponse('Could not save your feedback', 500)
  }
}
