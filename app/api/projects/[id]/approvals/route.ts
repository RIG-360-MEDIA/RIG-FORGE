import { type NextRequest } from 'next/server'

import { errorResponse, isJsonObject, successResponse } from '@/lib/api-helpers'
import { approvalsGuard, createApproval, listApprovals } from '@/lib/approvals/store'
import { validateApproval } from '@/lib/approvals/rules'

interface Ctx { params: { id: string } }

// GET /api/projects/:id/approvals — the project's approvals and their history.
export async function GET(request: NextRequest, { params }: Ctx) {
  const g = await approvalsGuard(request, params.id)
  if ('response' in g) return g.response
  try {
    return successResponse(await listApprovals(g.project.id))
  } catch (error) {
    console.error('[GET /api/projects/:id/approvals]', error)
    return errorResponse('Could not load approvals', 500)
  }
}

// POST /api/projects/:id/approvals — add one. Body: the approval (dates YYYY-MM-DD) and an optional eventNote.
export async function POST(request: NextRequest, { params }: Ctx) {
  const g = await approvalsGuard(request, params.id)
  if ('response' in g) return g.response
  const body = await request.json().catch(() => null)
  if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
  const v = validateApproval(body)
  if ('error' in v) return errorResponse(v.error, 400)
  const note = typeof body.eventNote === 'string' ? body.eventNote.trim().slice(0, 2000) || null : null
  try {
    return successResponse(await createApproval(g.project.id, g.userId, v.value, note), 201)
  } catch (error) {
    console.error('[POST /api/projects/:id/approvals]', error)
    return errorResponse('Could not save the approval', 500)
  }
}
