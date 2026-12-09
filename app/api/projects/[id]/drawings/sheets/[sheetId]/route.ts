import { type NextRequest } from 'next/server'

import { errorResponse, isJsonObject, successResponse } from '@/lib/api-helpers'
import { validateSheet } from '@/lib/drawings/rules'
import { DrawingError, drawingsGuard, updateSheet } from '@/lib/drawings/store'

interface Ctx { params: { id: string; sheetId: string } }

// PUT /api/projects/:id/drawings/sheets/:sheetId — the sheet as it is now (number, title, discipline, status, nasPath).
export async function PUT(request: NextRequest, { params }: Ctx) {
  const g = await drawingsGuard(request, params.id)
  if ('response' in g) return g.response
  const body = await request.json().catch(() => null)
  if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
  const v = validateSheet(body)
  if ('error' in v) return errorResponse(v.error, 400)
  try {
    const row = await updateSheet(g.project.id, params.sheetId, g.userId, v.value)
    return row ? successResponse(row) : errorResponse('Sheet not found', 404)
  } catch (error) {
    if (error instanceof DrawingError) return errorResponse(error.message, error.status)
    console.error('[PUT /api/projects/:id/drawings/sheets/:sheetId]', error)
    return errorResponse('Could not save the sheet', 500)
  }
}
