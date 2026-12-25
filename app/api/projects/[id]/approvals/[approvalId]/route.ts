import { type NextRequest } from 'next/server'

import { errorResponse, isJsonObject, successResponse } from '@/lib/api-helpers'
import { approvalsGuard, updateApproval } from '@/lib/approvals/store'
import { validateApproval } from '@/lib/approvals/rules'

interface Ctx { params: { id: string; approvalId: string } }

// PUT /api/projects/:id/approvals/:approvalId — the whole approval as it is now, plus an optional eventNote
// (for example the authority's query). Recorded in its history with who changed what.
export async function PUT(request: NextRequest, { params }: Ctx) {
  const g = await approvalsGuard(request, params.id)
  if ('response' in g) return g.response
  const body = await request.json().catch(() => null)
  if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
  const v = validateApproval(body)
  if ('error' in v) return errorResponse(v.error, 400)
  const note = typeof body.eventNote === 'string' ? body.eventNote.trim().slice(0, 2000) || null : null
  try {
    const row = await updateApproval(g.project.id, params.approvalId, g.userId, v.value, note)
    return row ? successResponse(row) : errorResponse('Approval not found', 404)
  } catch (error) {
    console.error('[PUT /api/projects/:id/approvals/:approvalId]', error)
    return errorResponse('Could not save the approval', 500)
  }
}
