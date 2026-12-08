import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { editRule, reviewRule, rulesReviewReady } from '@/lib/rules/admin-store'
import { databaseRefusal } from '@/lib/rules/review'

interface Ctx { params: { id: string } }

// PATCH /api/admin/rules/:id  { version, action: edit|approve|reject, fields?, note? }
// Edit a proposed row, or approve/reject it. The database trigger refuses
// overlapping approved bands and edits to approved rows; its words are shown.
export async function PATCH(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const version = Number(body.version)
  if (!Number.isInteger(version)) return errorResponse('version is required', 400)
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 1000) : null
  try {
    if (!(await rulesReviewReady())) return errorResponse('The rules tables are not set up yet.', 503)
    let r
    if (body.action === 'edit') {
      const fields = body.fields
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return errorResponse('fields must be an object', 400)
      r = await editRule(params.id, version, fields as Record<string, unknown>, caller.userId)
    } else if (body.action === 'approve' || body.action === 'reject') {
      r = await reviewRule(params.id, version, body.action, caller.userId, note)
    } else {
      return errorResponse('action must be edit, approve or reject', 400)
    }
    if (!r.ok) return errorResponse(r.error, r.status)
    return successResponse(r.rule)
  } catch (error) {
    const refusal = databaseRefusal(error)
    if (refusal) return errorResponse(refusal, 409)
    console.error('[PATCH /api/admin/rules/:id]', error)
    return errorResponse('Could not save the rule', 500)
  }
}
