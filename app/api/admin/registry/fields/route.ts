import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isMissingTableError, requireAdmin } from '@/lib/admin/require-admin'
import { parseQueueFilters } from '@/lib/registry/fields'
import { listQueue } from '@/lib/registry/field-store'

// GET /api/admin/registry/fields?status=proposed&field=&doc=&page=
// The field review queue (plan P2 ST2.03.03): proposed field values with their
// page and quoted span, hard-filter fields first. Admins only.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  try {
    return successResponse(await listQueue(parseQueueFilters(new URL(request.url).searchParams)))
  } catch (error) {
    if (isMissingTableError(error)) return errorResponse('Field review is not set up yet (prisma/manual/2026-12-15-rag-registry-v2.sql).', 503)
    console.error('[GET /api/admin/registry/fields]', error)
    return errorResponse('Could not load the review queue', 500)
  }
}
