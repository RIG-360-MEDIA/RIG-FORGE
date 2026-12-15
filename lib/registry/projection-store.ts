/**
 * Registry rows for the projection (plan P2 ST2.04.01): RagDocument with the
 * v2 columns, and the APPROVED field values a context prefix may use. Read
 * only. Raw SQL because Prisma cannot read a daterange column; every query
 * names the organisation.
 */
import { type PrismaClient } from '@prisma/client'

import { type ApprovedFields, type RegistryRowV2 } from './projection'

interface Raw {
  id: string; server: string; path: string; fileName: string; status: string; familyId: string | null; supersedesId: string | null
  amendsId: string | null; effectiveFrom: string | null; year: number | null; dateSource: string | null; reviewStatus: string
  jurisdictionState: string | null; jurisdictionCity: string | null; docType: string | null; evidence: unknown
  workId: string | null; validFrom: string | null; validTo: string | null; instrumentKind: string | null; copyClusterId: string | null
}

/** Fields a context prefix may state, once approved. */
export const PREFIX_FIELDS = ['titleEn', 'title', 'jurisdictionState', 'instrumentKind', 'year'] as const

/**
 * Every non-rejected registry row of a collection, with its approved prefix
 * fields. `onlyApproved`: rows whose reviewStatus is approved (the v1 live
 * sync's rule, for the drift check of a v1-stamped collection).
 */
export async function loadRegistryRowsV2(db: PrismaClient, organizationId: string, collection = 'bylaws', onlyApproved = false): Promise<RegistryRowV2[]> {
  const rows = await db.$queryRawUnsafe<Raw[]>(
    `SELECT "id", "server", "path", "fileName", "status", "familyId", "supersedesId", "amendsId",
            to_char("effectiveFrom", 'YYYY-MM-DD') AS "effectiveFrom", "year", "dateSource", "reviewStatus",
            "jurisdictionState", "jurisdictionCity", "docType", "evidence", "workId",
            to_char(lower("validDuring"), 'YYYY-MM-DD') AS "validFrom", to_char(upper("validDuring"), 'YYYY-MM-DD') AS "validTo",
            "instrumentKind", "copyClusterId"
       FROM "RagDocument"
      WHERE "organizationId" = $1 AND "collection" = $2 AND "reviewStatus" <> 'rejected'
        AND ($3::boolean IS FALSE OR "reviewStatus" = 'approved')`,
    organizationId, collection, onlyApproved,
  )
  const fields = await db.$queryRawUnsafe<Array<{ documentId: string; field: string; value: unknown }>>(
    `SELECT "documentId", "field", "value" FROM "RagFieldValue"
      WHERE "organizationId" = $1 AND "reviewStatus" = 'approved' AND "field" = ANY($2::text[])`,
    organizationId, [...PREFIX_FIELDS],
  )
  const approved = new Map<string, ApprovedFields>()
  for (const f of fields) {
    const a = approved.get(f.documentId) ?? {}
    if (f.field === 'year') a.year = typeof f.value === 'number' ? f.value : null
    else if (typeof f.value === 'string') (a as Record<string, unknown>)[f.field] = f.value
    approved.set(f.documentId, a)
  }
  const ids = new Set(rows.map((r) => r.id))
  const pathIds = new Map(rows.map((r) => [r.path, r.id]))
  return rows.map(({ evidence, ...r }) => {
    const dup = (evidence as { review?: { duplicateOf?: unknown } } | null)?.review?.duplicateOf
    return {
      ...r,
      year: r.year === null ? null : Number(r.year),
      supersedesId: r.supersedesId && ids.has(r.supersedesId) ? r.supersedesId : null,
      amendsId: r.amendsId && ids.has(r.amendsId) ? r.amendsId : null,
      duplicateOfPath: typeof dup === 'string' && pathIds.has(dup) ? dup : null,
      approved: approved.get(r.id) ?? {},
    }
  })
}
