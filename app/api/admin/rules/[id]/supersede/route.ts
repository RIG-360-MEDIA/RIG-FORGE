import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { rulesReviewReady, supersedeRule } from '@/lib/rules/admin-store'
import { databaseRefusal } from '@/lib/rules/review'

interface Ctx { params: { id: string } }

// POST /api/admin/rules/:id/supersede  { fields }
// Approved rows never change. This adds a PROPOSED copy with the changes that
// points at the approved row; approving the copy marks the old row superseded.
export async function POST(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const fields = body.fields ?? {}
  if (typeof fields !== 'object' || Array.isArray(fields)) return errorResponse('fields must be an object', 400)
  try {
    if (!(await rulesReviewReady())) return errorResponse('The rules tables are not set up yet.', 503)
    const r = await supersedeRule(params.id, fields as Record<string, unknown>, caller.userId)
    if (!r.ok) return errorResponse(r.error, r.status)
    return successResponse(r.rule, 201)
  } catch (error) {
    const refusal = databaseRefusal(error)
    if (refusal) return errorResponse(refusal, 409)
    console.error('[POST /api/admin/rules/:id/supersede]', error)
    return errorResponse('Could not start the replacement', 500)
  }
}
