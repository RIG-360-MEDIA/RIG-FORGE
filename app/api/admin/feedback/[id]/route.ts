import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { prisma } from '@/lib/db'

interface Ctx { params: { id: string } }

// PATCH /api/admin/feedback/:id  { reviewStatus: open|reviewed|actioned, reviewNote? }
export async function PATCH(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const status = body.reviewStatus
  if (status !== 'open' && status !== 'reviewed' && status !== 'actioned') return errorResponse('reviewStatus must be open, reviewed or actioned', 400)
  const note = typeof body.reviewNote === 'string' ? body.reviewNote.trim().slice(0, 1000) : undefined
  try {
    const n = await prisma.ragFeedback.updateMany({
      where: { id: params.id },
      data: {
        reviewStatus: status,
        ...(note !== undefined && { reviewNote: note || null }),
        reviewedBy: status === 'open' ? null : caller.userId,
        reviewedAt: status === 'open' ? null : new Date(),
      },
    })
    if (n.count === 0) return errorResponse('Feedback not found', 404)
    return successResponse({ id: params.id, reviewStatus: status })
  } catch (error) {
    console.error('[PATCH /api/admin/feedback/:id]', error)
    return errorResponse('Could not update feedback', 500)
  }
}
