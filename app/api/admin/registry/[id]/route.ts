import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { prisma } from '@/lib/db'
import { changeDocument, optionalColumns, optionalValues, type ChangeAction } from '@/lib/registry/admin-store'

interface Ctx { params: { id: string } }

// GET /api/admin/registry/:id — one document, its history and its links
// (supersedes, inherits from, the documents that supersede it, its family).
export async function GET(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  try {
    const doc = await prisma.ragDocument.findFirst({ where: { id: params.id } })
    if (!doc) return errorResponse('Document not found', 404)
    const cols = await optionalColumns()
    const extra = (await optionalValues([doc.id], cols)).get(doc.id) ?? {}
    const familyId = typeof extra.familyId === 'string' ? extra.familyId : null
    const amendsId = typeof extra.amendsId === 'string' ? extra.amendsId : null
    const linkIds = [doc.supersedesId, doc.inheritsFromId, amendsId].filter((x): x is string => !!x)
    const [history, links, supersededBy, family] = await Promise.all([
      prisma.ragDocumentHistory.findMany({ where: { documentId: doc.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.ragDocument.findMany({ where: { id: { in: linkIds } }, select: { id: true, fileName: true, status: true, year: true } }),
      prisma.ragDocument.findMany({ where: { supersedesId: doc.id }, select: { id: true, fileName: true, status: true, year: true } }),
      familyId && cols.includes('familyId')
        ? prisma.$queryRawUnsafe<Array<{ id: string; fileName: string; status: string; year: number | null }>>(
            `SELECT "id", "fileName", "status", "year" FROM "RagDocument" WHERE "organizationId" = $1 AND "familyId"::text = $2 AND "id" <> $3 ORDER BY "year" NULLS LAST LIMIT 50`,
            doc.organizationId, familyId, doc.id)
        : Promise.resolve([]),
    ])
    const changers = [...new Set(history.map((h) => h.changedBy).filter((x): x is string => !!x))]
    const people = await prisma.user.findMany({ where: { id: { in: changers } }, select: { id: true, name: true } })
    const nameOf = new Map(people.map((p) => [p.id, p.name]))
    return successResponse({
      doc: { ...doc, ...extra },
      optionalColumns: cols,
      history: history.map((h) => ({ ...h, changedByName: h.changedBy ? nameOf.get(h.changedBy) ?? h.changedBy : null })),
      links: {
        supersedes: links.find((l) => l.id === doc.supersedesId) ?? null,
        inheritsFrom: links.find((l) => l.id === doc.inheritsFromId) ?? null,
        amends: amendsId ? links.find((l) => l.id === amendsId) ?? null : null,
        supersededBy,
        family,
      },
    })
  } catch (error) {
    console.error('[GET /api/admin/registry/:id]', error)
    return errorResponse('Could not load the document', 500)
  }
}

// PATCH /api/admin/registry/:id  { version, action: edit|accept|reject, fields?: {...}, reason? }
// Stale version -> 409. Every change writes RagDocumentHistory.
export async function PATCH(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const version = Number(body.version)
  if (!Number.isInteger(version)) return errorResponse('version is required', 400)
  const action = body.action as ChangeAction
  if (action !== 'edit' && action !== 'accept' && action !== 'reject') return errorResponse('action must be edit, accept or reject', 400)
  const fields = body.fields === undefined ? {} : body.fields
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) return errorResponse('fields must be an object', 400)
  const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 1000) : null
  try {
    const r = await changeDocument({ id: params.id, version, action, fields: fields as Record<string, unknown>, reason, userId: caller.userId })
    if (!r.ok) return errorResponse(r.error, r.status)
    return successResponse({ doc: r.doc, change: r.change })
  } catch (error) {
    // Check constraints (e.g. "unknown" approved without a note) surface plainly.
    const msg = error instanceof Error ? error.message : ''
    const constraint = /violates check constraint "([^"]+)"/.exec(msg)?.[1]
    if (constraint) return errorResponse(`The database refused this change (${constraint}).`, 400)
    console.error('[PATCH /api/admin/registry/:id]', error)
    return errorResponse('Could not save the change', 500)
  }
}
