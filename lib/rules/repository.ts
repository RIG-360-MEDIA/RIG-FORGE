/**
 * Loads rule rows for findRule (gap D1). Only rows a person approved or
 * code verified against the page ('verified', from the table extractor),
 * from registry documents that are approved, notified and in force today
 * for the state asked (invariant I-5): a proposal, a draft, a superseded or
 * an unreviewed document never answers. Unqualified table names follow the connection's schema
 * (production public, sandbox dev_perm).
 */
import { prisma } from '@/lib/db'

import type { Band, RuleParameter, RuleRow } from './find-rule'

interface RawRule {
  id: string
  documentId: string
  documentName: string
  parameter: RuleParameter
  useType: string
  terrain: 'plains' | 'hills' | null
  pa_lo: string | null
  pa_hi: string | null
  pa_lo_inc: boolean | null
  pa_hi_inc: boolean | null
  pa_null: boolean
  rw_lo: string | null
  rw_hi: string | null
  rw_lo_inc: boolean | null
  rw_hi_inc: boolean | null
  rw_null: boolean
  value: string | null
  valueText: string | null
  unitSi: string
  page: number
  originalText: string
  effectiveFrom: Date | null
  effectiveTo: Date | null
  subUse: string | null
  tableLabel: string | null
  printedValue: string | null
  unitPrinted: string | null
  areaType: string | null
}

function band(isNull: boolean, lo: string | null, hi: string | null, loInc: boolean | null, hiInc: boolean | null): Band | null {
  if (isNull) return null
  return { lower: lo === null ? null : Number(lo), upper: hi === null ? null : Number(hi), lowerInclusive: Boolean(loInc), upperInclusive: Boolean(hiInc) }
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)

export async function loadRules(organizationId: string, state: string, parameter: RuleParameter): Promise<RuleRow[]> {
  const rows = await prisma.$queryRawUnsafe<RawRule[]>(
    `SELECT r."id", r."documentId", d."fileName" AS "documentName", r."parameter", r."useType", r."terrain",
            lower(r."plotAreaRange")::text AS pa_lo, upper(r."plotAreaRange")::text AS pa_hi,
            lower_inc(r."plotAreaRange") AS pa_lo_inc, upper_inc(r."plotAreaRange") AS pa_hi_inc, r."plotAreaRange" IS NULL AS pa_null,
            lower(r."roadWidthRange")::text AS rw_lo, upper(r."roadWidthRange")::text AS rw_hi,
            lower_inc(r."roadWidthRange") AS rw_lo_inc, upper_inc(r."roadWidthRange") AS rw_hi_inc, r."roadWidthRange" IS NULL AS rw_null,
            r."value"::text AS value, r."valueText", r."unitSi", r."page", r."originalText", r."effectiveFrom", r."effectiveTo",
            r."subUse", r."tableLabel", r."printedValue", r."unitPrinted", r."otherConditions"->>'area' AS "areaType"
       FROM "Rule" r
       JOIN "RagDocument" d ON d."id" = r."documentId"
      WHERE r."organizationId" = $1 AND r."reviewStatus" IN ('approved', 'verified') AND r."parameter" = $3
        AND d."reviewStatus" = 'approved' AND d."status" = 'notified' AND d."jurisdictionState" = $2
        AND (d."effectiveTo" IS NULL OR d."effectiveTo" >= CURRENT_DATE)`,
    organizationId, state, parameter,
  )
  return rows.map((r) => ({
    id: r.id, documentId: r.documentId, documentName: r.documentName, parameter: r.parameter, useType: r.useType, terrain: r.terrain,
    plotArea: band(r.pa_null, r.pa_lo, r.pa_hi, r.pa_lo_inc, r.pa_hi_inc),
    roadWidth: band(r.rw_null, r.rw_lo, r.rw_hi, r.rw_lo_inc, r.rw_hi_inc),
    value: r.value === null ? null : Number(r.value), valueText: r.valueText, unitSi: r.unitSi, page: r.page, originalText: r.originalText,
    effectiveFrom: day(r.effectiveFrom), effectiveTo: day(r.effectiveTo),
    subUse: r.subUse, tableLabel: r.tableLabel, printed: r.printedValue,
    columnLabel: r.parameter === 'parking' ? null : r.unitPrinted,
    areaType: r.areaType === 'built_up' || r.areaType === 'non_built_up' ? r.areaType : null,
  }))
}
