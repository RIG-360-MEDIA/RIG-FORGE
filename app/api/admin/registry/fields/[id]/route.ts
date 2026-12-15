import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { changeField, type FieldAction } from '@/lib/registry/field-store'

interface Ctx { params: { id: string } }

// PATCH /api/admin/registry/fields/:id  { version, action: accept|edit|reject, value?, reason? }
// Stale version -> 409. Every change writes RagDocumentHistory. Admins only.
export async function PATCH(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const version = Number(body.version)
  if (!Number.isInteger(version)) return errorResponse('version is required', 400)
  const action = body.action as FieldAction
  if (action !== 'accept' && action !== 'edit' && action !== 'reject') return errorResponse('action must be accept, edit or reject', 400)
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 1000) : null
  try {
    const r = await changeField({ id: params.id, version, action, value: body.value, reason, userId: caller.userId })
    if (!r.ok) return errorResponse(r.error, r.status)
    return successResponse({ item: r.item })
  } catch (error) {
    const msg = error instanceof Error ? error.message : ''
    if (/one approved value per document field/.test(msg)) return errorResponse('Another value of this field was approved at the same time. Reload and try again.', 409)
    const constraint = /violates check constraint "([^"]+)"/.exec(msg)?.[1]
    if (constraint) return errorResponse(`The database refused this change (${constraint}).`, 400)
    console.error('[PATCH /api/admin/registry/fields/:id]', error)
    return errorResponse('Could not save the change', 500)
  }
}
