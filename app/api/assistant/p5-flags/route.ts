import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { authenticateActive } from '@/lib/authz'
import { p5Flags } from '@/lib/rag/answer-v2/flags'

// GET /api/assistant/p5-flags: which P5 answer flags are on, so the UI shows
// case tables, clarify turns and labels only when the server produces them.
// Server env is the single source; nothing is exposed that is not a boolean.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await authenticateActive(request)
  if (!caller) return errorResponse('Authentication required', 401)
  return successResponse(p5Flags())
}
