import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { createRuleTable, rulesReviewReady } from '@/lib/rules/admin-store'
import { databaseRefusal } from '@/lib/rules/review'

// POST /api/admin/rules/tables  { documentId, pageFrom, pageTo?, title?, parameterKinds?, notes? }
export async function POST(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const documentId = typeof body.documentId === 'string' ? body.documentId : ''
  if (!documentId) return errorResponse('documentId is required', 400)
  try {
    if (!(await rulesReviewReady())) return errorResponse('The rules tables are not set up yet.', 503)
    const r = await createRuleTable(documentId, body, caller.userId)
    if (!r.ok) return errorResponse(r.error, r.status)
    return successResponse({ id: r.id }, 201)
  } catch (error) {
    const refusal = databaseRefusal(error)
    if (refusal) return errorResponse(refusal, 409)
    console.error('[POST /api/admin/rules/tables]', error)
    return errorResponse('Could not add the table', 500)
  }
}
