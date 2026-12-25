import { type NextRequest } from 'next/server'

import { errorResponse, isJsonObject, successResponse } from '@/lib/api-helpers'
import { validateRevision, validateSheet } from '@/lib/drawings/rules'
import { createSheet, DrawingError, drawingsGuard, loadRegister } from '@/lib/drawings/store'

interface Ctx { params: { id: string } }

// GET /api/projects/:id/drawings — the register: sheets, revisions, transmittals and their items.
export async function GET(request: NextRequest, { params }: Ctx) {
  const g = await drawingsGuard(request, params.id)
  if ('response' in g) return g.response
  try {
    return successResponse(await loadRegister(g.project.id))
  } catch (error) {
    console.error('[GET /api/projects/:id/drawings]', error)
    return errorResponse('Could not load the drawing register', 500)
  }
}

// POST /api/projects/:id/drawings — add a sheet. Body: number, title, discipline?, status?, nasPath?,
// and optionally its first revision { revision: { code, date, description? } }.
export async function POST(request: NextRequest, { params }: Ctx) {
  const g = await drawingsGuard(request, params.id)
  if ('response' in g) return g.response
  const body = await request.json().catch(() => null)
  if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
  const v = validateSheet(body)
  if ('error' in v) return errorResponse(v.error, 400)
  let first = null
  if (isJsonObject(body.revision)) {
    const r = validateRevision(body.revision)
    if ('error' in r) return errorResponse(r.error, 400)
    first = r.value
  }
  try {
    return successResponse(await createSheet(g.project.id, g.userId, v.value, first), 201)
  } catch (error) {
    if (error instanceof DrawingError) return errorResponse(error.message, error.status)
    console.error('[POST /api/projects/:id/drawings]', error)
    return errorResponse('Could not save the sheet', 500)
  }
}
