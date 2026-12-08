import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isMissingTableError, requireAdmin } from '@/lib/admin/require-admin'
import { prisma } from '@/lib/db'
import { optionalColumns, optionalValues, whereFor } from '@/lib/registry/admin-store'
import { missingDate, parseFilters } from '@/lib/registry/review'

const PAGE_SIZE = 50

// GET /api/admin/registry?state=&docType=&status=&reviewStatus=&missingDate=1&q=&page=
// The registry review list (plan S1.4.3): documents with their proposed fields
// and evidence, filters, and counts per review status. state=national lists
// documents with no state.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const q = new URL(request.url).searchParams
  const filters = parseFilters(q)
  const page = Math.max(1, Math.min(1000, Number(q.get('page')) || 1))
  try {
    const where = whereFor(filters)
    const [items, total, byReview, states, cols] = await Promise.all([
      prisma.ragDocument.findMany({
        where,
        orderBy: [{ jurisdictionState: 'asc' }, { fileName: 'asc' }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      prisma.ragDocument.count({ where }),
      prisma.ragDocument.groupBy({ by: ['reviewStatus'], _count: { _all: true } }),
      prisma.ragDocument.findMany({ distinct: ['jurisdictionState'], select: { jurisdictionState: true }, orderBy: { jurisdictionState: 'asc' } }),
      optionalColumns(),
    ])
    const extra = await optionalValues(items.map((i) => i.id), cols)
    return successResponse({
      items: items.map((d) => ({ ...d, ...(extra.get(d.id) ?? {}), missingDate: missingDate(d) })),
      total,
      page,
      pageSize: PAGE_SIZE,
      reviewCounts: Object.fromEntries(byReview.map((r) => [r.reviewStatus, r._count._all])),
      states: states.map((s) => s.jurisdictionState ?? 'national'),
      optionalColumns: cols,
    })
  } catch (error) {
    if (isMissingTableError(error)) return errorResponse('The registry is not set up yet (prisma/manual/2026-12-08-rag-registry.sql).', 503)
    console.error('[GET /api/admin/registry]', error)
    return errorResponse('Could not load the registry', 500)
  }
}
