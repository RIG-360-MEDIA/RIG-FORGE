import { type NextRequest } from 'next/server'

import { errorResponse, isJsonObject, successResponse } from '@/lib/api-helpers'
import { validateRevision } from '@/lib/drawings/rules'
import { addRevision, DrawingError, drawingsGuard } from '@/lib/drawings/store'

interface Ctx { params: { id: string; sheetId: string } }

// POST /api/projects/:id/drawings/sheets/:sheetId/revisions — a new revision { code, date, description? }.
export async function POST(request: NextRequest, { params }: Ctx) {
  const g = await drawingsGuard(request, params.id)
  if ('response' in g) return g.response
  const body = await request.json().catch(() => null)
  if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
  const v = validateRevision(body)
  if ('error' in v) return errorResponse(v.error, 400)
  try {
    const row = await addRevision(g.project.id, params.sheetId, g.userId, v.value)
    return row ? successResponse(row, 201) : errorResponse('Sheet not found', 404)
  } catch (error) {
    if (error instanceof DrawingError) return errorResponse(error.message, error.status)
    console.error('[POST /api/projects/:id/drawings/sheets/:sheetId/revisions]', error)
    return errorResponse('Could not save the revision', 500)
  }
}
