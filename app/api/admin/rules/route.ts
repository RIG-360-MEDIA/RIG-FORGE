import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { prisma } from '@/lib/db'
import { createRule, documentsWithRules, listRules, ruleHistory, rulesReviewReady } from '@/lib/rules/admin-store'
import { databaseRefusal } from '@/lib/rules/review'

const NOT_READY = 'The rules tables are not set up yet (prisma/manual/2026-12-08-rag-rules.sql, then 2026-12-09-rule-history.sql).'

// GET /api/admin/rules?documentId=…  — that document's rule tables, rows and history.
// GET /api/admin/rules?q=…           — bylaws documents with their rule counts.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const q = new URL(request.url).searchParams
  try {
    if (!(await rulesReviewReady())) return errorResponse(NOT_READY, 503)
    const documentId = q.get('documentId')
    if (!documentId) return successResponse({ documents: await documentsWithRules(q.get('q')) })
    const doc = await prisma.ragDocument.findFirst({
      where: { id: documentId },
      select: { id: true, fileName: true, path: true, server: true, jurisdictionState: true, docType: true, status: true, reviewStatus: true, year: true },
    })
    if (!doc) return errorResponse('Document not found', 404)
    const [{ tables, rules }, history] = await Promise.all([listRules(documentId), ruleHistory(documentId)])
    return successResponse({ document: doc, tables, rules, history })
  } catch (error) {
    console.error('[GET /api/admin/rules]', error)
    return errorResponse('Could not load rules', 500)
  }
}

// POST /api/admin/rules  { documentId, parameter, useType, terrain?, plotAreaRange?, roadWidthRange?,
//   value? | valueText?, unitPrinted?, unitSi, page, originalText, originalLanguage?, effectiveFrom?, effectiveTo?, ruleTableId? }
// Adds a PROPOSED row. Bands: {lo, hi} meaning [lo,hi) (plot in sq m, road in m).
export async function POST(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const documentId = typeof body.documentId === 'string' ? body.documentId : ''
  if (!documentId) return errorResponse('documentId is required', 400)
  try {
    if (!(await rulesReviewReady())) return errorResponse(NOT_READY, 503)
    const r = await createRule(documentId, body, caller.userId)
    if (!r.ok) return errorResponse(r.error, r.status)
    return successResponse(r.rule, 201)
  } catch (error) {
    const refusal = databaseRefusal(error)
    if (refusal) return errorResponse(refusal, 409)
    console.error('[POST /api/admin/rules]', error)
    return errorResponse('Could not add the rule', 500)
  }
}
