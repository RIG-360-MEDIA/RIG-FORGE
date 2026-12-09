import { type NextRequest, type NextResponse } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { authenticateActive } from '@/lib/authz'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'
import { findShelfAnswer } from '@/lib/shelf/store'

// GET /api/shelf/match?q=...&state=...&area=central
// The firm-approved answer for this question (feature 11), or { match: null }.
// Any signed-in user; same limit bucket as document search. Called alongside
// the normal answer, never instead of it, so a miss or a fault costs nothing.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await authenticateActive(request)
  if (!caller) return errorResponse('Authentication required', 401)
  const limited = await rateLimitResponse(caller.userId, 'rag-search')
  if (limited) return limited
  const p = new URL(request.url).searchParams
  const q = (p.get('q') ?? '').trim()
  if (q.length < 3 || q.length > 1000) return errorResponse('Question must be 3 to 1000 characters', 400)
  const state = (p.get('state') ?? '').trim().slice(0, 80) || null
  const area = p.get('area') === 'central' ? 'central' : null
  const match = await findShelfAnswer(q, { state, area })
  return successResponse({ match })
}
