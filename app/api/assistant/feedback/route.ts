import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse, isJsonObject } from '@/lib/api-helpers'
import { authenticateActive } from '@/lib/authz'
import { isMissingTableError } from '@/lib/admin/require-admin'
import { prisma } from '@/lib/db'
import { validateFeedback } from '@/lib/feedback/feedback'
import { doorFor } from '@/lib/rag/forge-door/config'
import { tellAdmins } from '@/lib/rag/forge-door/wrong'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'
import { getOrgId } from '@/lib/tenant-context'

// POST /api/assistant/feedback  { queryLogId, rating: up|down, reasons?: [...], comment? }
// Thumbs up/down on a document answer (gap G4), for the assistant and the
// Bylaws tab. Only the person who asked may rate the answer; voting again
// replaces the earlier vote.
export async function POST(request: NextRequest): Promise<NextResponse> {
  const caller = await authenticateActive(request)
  if (!caller) return errorResponse('Authentication required', 401)
  const limited = await rateLimitResponse(caller.userId, 'rag-feedback')
  if (limited) return limited

  let body: unknown
  try { body = await request.json() } catch { return errorResponse('Invalid JSON', 400) }
  if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
  const v = validateFeedback(body)
  if (!v.ok) return errorResponse(v.error, 400)

  try {
    // The caller's own question, in this company (auto-scoped).
    const log = await prisma.ragQueryLog.findFirst({
      where: { id: v.value.queryLogId, userId: caller.userId },
      select: { id: true, route: true, question: true },
    })
    if (!log) return errorResponse('That answer was not found', 404)
    const route = log.route === 'bylaws_tab' ? 'bylaws_tab' : 'chat_docs'
    const data = { rating: v.value.rating, reasons: v.value.reasons, comment: v.value.comment }
    // Only behind the switch, and only for a new vote: saying it again tells nobody twice.
    const tell = !!doorFor(getOrgId()) && v.value.rating === 'down' && v.value.reasons.includes('wrong_figure')
    const had = tell
      ? await prisma.ragFeedback.findUnique({ where: { userId_queryLogId: { userId: caller.userId, queryLogId: log.id } }, select: { rating: true, reasons: true } })
      : null
    const saved = await prisma.ragFeedback.upsert({
      where: { userId_queryLogId: { userId: caller.userId, queryLogId: log.id } },
      create: { userId: caller.userId, queryLogId: log.id, route, ...data },
      // A changed vote is reviewed again.
      update: { ...data, reviewStatus: 'open', reviewedAt: null, reviewedBy: null },
      select: { id: true, rating: true, reasons: true },
    })
    // A wrong figure is told to a person at once, not only kept for the weekly review.
    if (tell && !(had?.rating === 'down' && had.reasons.includes('wrong_figure'))) {
      await tellAdmins({ organizationId: getOrgId(), userId: caller.userId, about: `${log.question} ${v.value.comment ?? ''}` })
        .catch((error) => console.error('[POST /api/assistant/feedback] the admins were not told:', error instanceof Error ? error.name : 'unknown error'))
    }
    return successResponse(saved)
  } catch (error) {
    if (isMissingTableError(error)) return errorResponse('Feedback is not set up yet', 503)
    console.error('[POST /api/assistant/feedback]', error)
    return errorResponse('Could not save your feedback', 500)
  }
}
