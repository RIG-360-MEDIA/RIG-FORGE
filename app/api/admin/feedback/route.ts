import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isMissingTableError, requireAdmin } from '@/lib/admin/require-admin'
import { prisma } from '@/lib/db'
import { reviewWindow } from '@/lib/feedback/feedback'

// GET /api/admin/feedback?days=7&rating=down&status=open — the weekly review
// (gap G4): thumbs-down answers with the logged question, outcome, state and
// the passages it was answered from (document path, passage number, score;
// references only), newest first. Also the week's up/down totals.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const q = new URL(request.url).searchParams
  const { from, to, days } = reviewWindow(q.get('days'))
  const rating = q.get('rating') === 'up' ? 'up' : q.get('rating') === 'all' ? undefined : 'down'
  const status = ['open', 'reviewed', 'actioned'].includes(q.get('status') ?? '') ? (q.get('status') as string) : undefined
  try {
    const where = { createdAt: { gte: from, lte: to }, ...(rating && { rating }), ...(status && { reviewStatus: status }) }
    const [rows, totals] = await Promise.all([
      prisma.ragFeedback.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 }),
      prisma.ragFeedback.groupBy({ by: ['rating'], where: { createdAt: { gte: from, lte: to } }, _count: { _all: true } }),
    ])
    const logIds = [...new Set(rows.map((r) => r.queryLogId))]
    const userIds = [...new Set(rows.map((r) => r.userId))]
    const [logs, users] = await Promise.all([
      prisma.ragQueryLog.findMany({
        where: { id: { in: logIds } },
        select: { id: true, question: true, route: true, source: true, state: true, area: true, outcome: true, passages: true, topScore: true, allMatched: true, cited: true, provider: true, model: true, createdAt: true },
      }),
      prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
    ])
    const logById = new Map(logs.map((l) => [l.id, l]))
    const nameById = new Map(users.map((u) => [u.id, u.name]))
    return successResponse({
      window: { from, to, days },
      totals: Object.fromEntries(totals.map((t) => [t.rating, t._count._all])),
      items: rows.map((r) => ({ ...r, userName: nameById.get(r.userId) ?? null, query: logById.get(r.queryLogId) ?? null })),
    })
  } catch (error) {
    if (isMissingTableError(error)) return successResponse({ window: { from, to, days }, totals: {}, items: [], tableMissing: true })
    console.error('[GET /api/admin/feedback]', error)
    return errorResponse('Could not load feedback', 500)
  }
}
