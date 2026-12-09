import { type NextRequest } from 'next/server'

import { errorResponse, isJsonObject, successResponse } from '@/lib/api-helpers'
import { validateTransmittal } from '@/lib/drawings/rules'
import { createTransmittal, DrawingError, drawingsGuard } from '@/lib/drawings/store'

interface Ctx { params: { id: string } }

// POST /api/projects/:id/drawings/transmittals — { date, toName, toCompany?, purpose, note?, items: [{ sheetId, revision }] }.
// Numbered T-001, T-002 ... per project. Transmittals are a permanent record: no edit, no delete.
export async function POST(request: NextRequest, { params }: Ctx) {
  const g = await drawingsGuard(request, params.id)
  if ('response' in g) return g.response
  const body = await request.json().catch(() => null)
  if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
  const v = validateTransmittal(body)
  if ('error' in v) return errorResponse(v.error, 400)
  try {
    return successResponse(await createTransmittal(g.project.id, g.userId, v.value), 201)
  } catch (error) {
    if (error instanceof DrawingError) return errorResponse(error.message, error.status)
    console.error('[POST /api/projects/:id/drawings/transmittals]', error)
    return errorResponse('Could not save the transmittal', 500)
  }
}
