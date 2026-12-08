import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { bulkAccept } from '@/lib/registry/admin-store'

const MAX_ITEMS = 200

// POST /api/admin/registry/bulk-accept  { items: [{id, version}], reason? }
// Accept many proposals as they stand ("obvious folders", plan S1.4.3). Each
// row is checked and versioned on its own; the result lists what failed.
export async function POST(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const raw = body.items
  if (!Array.isArray(raw) || raw.length === 0) return errorResponse('items is required', 400)
  if (raw.length > MAX_ITEMS) return errorResponse(`At most ${MAX_ITEMS} documents at a time`, 400)
  const items: Array<{ id: string; version: number }> = []
  for (const it of raw) {
    const id = (it as { id?: unknown })?.id
    const version = Number((it as { version?: unknown })?.version)
    if (typeof id !== 'string' || !id || !Number.isInteger(version)) return errorResponse('each item needs id and version', 400)
    items.push({ id, version })
  }
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 1000) : null
  try {
    const results = await bulkAccept(items, caller.userId, reason)
    return successResponse({ accepted: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok), results })
  } catch (error) {
    console.error('[POST /api/admin/registry/bulk-accept]', error)
    return errorResponse('Bulk accept failed', 500)
  }
}
