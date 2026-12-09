import { type NextRequest, type NextResponse } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { isMissingTableError, jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { prisma } from '@/lib/db'
import { validateShelfInput } from '@/lib/shelf/match'
import { createShelfAnswer, listShelf } from '@/lib/shelf/store'

// GET /api/admin/shelf?status=active|needs_review|retired|all  the shelf (re-checked for freshness)
// GET /api/admin/shelf?docs=<text>                            registry documents to cite
// GET /api/admin/shelf?fromQueryLogId=<id>                    prefill from a logged question
export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const q = new URL(request.url).searchParams
  try {
    if (q.has('docs')) {
      const text = (q.get('docs') ?? '').trim().slice(0, 120)
      const documents = await prisma.ragDocument.findMany({
        where: text ? { OR: [{ fileName: { contains: text, mode: 'insensitive' } }, { title: { contains: text, mode: 'insensitive' } }, { jurisdictionState: { contains: text, mode: 'insensitive' } }] } : {},
        orderBy: [{ jurisdictionState: 'asc' }, { fileName: 'asc' }],
        take: 30,
        select: { id: true, fileName: true, title: true, jurisdictionState: true, status: true, year: true, version: true },
      })
      return successResponse({ documents })
    }
    const fromId = q.get('fromQueryLogId')
    if (fromId) {
      const log = await prisma.ragQueryLog.findFirst({ where: { id: fromId }, select: { id: true, question: true, state: true, area: true, passages: true } })
      if (!log) return errorResponse('Question not found', 404)
      const paths = (Array.isArray(log.passages) ? log.passages : []).map((p) => (p as { path?: string }).path).filter((p): p is string => !!p)
      const documents = paths.length
        ? await prisma.ragDocument.findMany({ where: { path: { in: [...new Set(paths)] } }, select: { id: true, fileName: true, title: true, jurisdictionState: true, status: true, year: true, version: true } })
        : []
      return successResponse({ prefill: { queryLogId: log.id, question: log.question, state: log.area === 'central' ? null : log.state, documents } })
    }
    const s = q.get('status')
    const status = s === 'needs_review' || s === 'retired' || s === 'all' ? s : 'active'
    return successResponse(await listShelf(status))
  } catch (error) {
    if (isMissingTableError(error)) return successResponse({ counts: {}, items: [], tableMissing: true })
    console.error('[GET /api/admin/shelf]', error)
    return errorResponse('Could not load the shelf', 500)
  }
}

// POST /api/admin/shelf  { question, aliases[], state, answer, citations[{documentId,page,quote}], reviewDays, fromQueryLogId? }
export async function POST(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const v = validateShelfInput(body)
  if ('error' in v) return errorResponse(v.error, 400)
  const from = typeof body.fromQueryLogId === 'string' && body.fromQueryLogId.length <= 64 ? body.fromQueryLogId : null
  try {
    const r = await createShelfAnswer(v.value, caller.userId, from)
    if ('error' in r) return errorResponse(r.error, 400)
    return successResponse(r, 201)
  } catch (error) {
    if (isMissingTableError(error)) return errorResponse('The shelf table is not set up yet', 503)
    console.error('[POST /api/admin/shelf]', error)
    return errorResponse('Could not save the answer', 500)
  }
}
