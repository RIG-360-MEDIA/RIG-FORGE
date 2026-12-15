/** Registry rows for the lineage tools (plan P2 S2.02): read only, raw SQL (validDuring is a daterange). */
import { type PrismaClient } from '@prisma/client'

import { type LineageRow } from './lineage'

export async function loadLineageRows(db: PrismaClient, organizationId: string, collection = 'bylaws'): Promise<LineageRow[]> {
  return db.$queryRawUnsafe<LineageRow[]>(
    `SELECT "id", "fileName", "familyId", "workId", "status", "supersedesId", "amendsId",
            to_char("effectiveFrom", 'YYYY-MM-DD') AS "effectiveFrom",
            to_char(lower("validDuring"), 'YYYY-MM-DD') AS "validFrom", to_char(upper("validDuring"), 'YYYY-MM-DD') AS "validTo",
            "reviewStatus", "reviewNote", "instrumentKind", "version", "reviewedBy", to_char("reviewedAt", 'YYYY-MM-DD') AS "reviewedAt"
       FROM "RagDocument" WHERE "organizationId" = $1 AND "collection" = $2 ORDER BY "id"`,
    organizationId, collection,
  )
}
