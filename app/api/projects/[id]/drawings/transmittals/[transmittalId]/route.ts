import { type NextRequest } from 'next/server'

import { errorResponse, isJsonObject, successResponse } from '@/lib/api-helpers'
import { acknowledgeTransmittal, drawingsGuard } from '@/lib/drawings/store'

interface Ctx { params: { id: string; transmittalId: string } }

// PATCH /api/projects/:id/drawings/transmittals/:transmittalId — { acknowledgedOn: 'YYYY-MM-DD' | null }.
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const g = await drawingsGuard(request, params.id)
  if ('response' in g) return g.response
  const body = await request.json().catch(() => null)
  if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
  const raw = body.acknowledgedOn
  let on: Date | null = null
  if (raw !== null && raw !== undefined && raw !== '') {
    if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00.000Z`))) return errorResponse('acknowledgedOn must be YYYY-MM-DD', 400)
    on = new Date(`${raw}T00:00:00.000Z`)
  }
  try {
    const row = await acknowledgeTransmittal(g.project.id, params.transmittalId, on)
    return row ? successResponse(row) : errorResponse('Transmittal not found', 404)
  } catch (error) {
    console.error('[PATCH /api/projects/:id/drawings/transmittals/:transmittalId]', error)
    return errorResponse('Could not save the acknowledgement', 500)
  }
}
