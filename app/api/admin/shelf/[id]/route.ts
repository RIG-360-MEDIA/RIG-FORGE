import { type NextRequest, type NextResponse } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { validateShelfInput } from '@/lib/shelf/match'
import { reapproveShelfAnswer, retireShelfAnswer } from '@/lib/shelf/store'

// PUT /api/admin/shelf/:id  edit and re-approve (new document snapshot, new review date)
export async function PUT(request: NextRequest, { params }: { params: { id: string } }): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const v = validateShelfInput(body)
  if ('error' in v) return errorResponse(v.error, 400)
  try {
    const r = await reapproveShelfAnswer(params.id, v.value, caller.userId)
    if (!r) return errorResponse('Not found', 404)
    if ('error' in r) return errorResponse(r.error, 400)
    return successResponse(r)
  } catch (error) {
    console.error('[PUT /api/admin/shelf/:id]', error)
    return errorResponse('Could not save the answer', 500)
  }
}

// DELETE /api/admin/shelf/:id  { note? }  retire (kept for the record, never served)
export async function DELETE(request: NextRequest, { params }: { params: { id: string } }): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  let note: string | null = null
  try { const b = (await request.json()) as { note?: unknown }; note = typeof b?.note === 'string' ? b.note : null } catch { /* no body */ }
  try {
    return (await retireShelfAnswer(params.id, note)) ? successResponse({ id: params.id, status: 'retired' }) : errorResponse('Not found', 404)
  } catch (error) {
    console.error('[DELETE /api/admin/shelf/:id]', error)
    return errorResponse('Could not retire the answer', 500)
  }
}
