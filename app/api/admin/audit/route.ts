import { type NextRequest, type NextResponse } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { requireAdmin } from '@/lib/admin/require-admin'
import { parseTimelineQuery, readTimeline } from '@/lib/audit/timeline'

// GET /api/admin/audit?sources=admin,registry&actor=<userId>&target=<id>&before=<iso>&limit=50
// One newest-first timeline of recorded admin changes (feature 12). Admins only.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const q = parseTimelineQuery(new URL(request.url).searchParams)
  try {
    const events = await readTimeline(q)
    const next = events.length === q.limit ? events[events.length - 1].at : null
    return successResponse({ events, next })
  } catch (error) {
    console.error('[GET /api/admin/audit]', error)
    return errorResponse('Could not load the audit trail', 500)
  }
}
