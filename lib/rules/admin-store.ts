/**
 * Storage for the rules review screen (plan S1.5.2). Raw SQL: Prisma has no
 * numrange type. Unqualified table names follow the connection's schema
 * (production public, sandbox dev_perm); every query names the company.
 *
 * The Rule_guard trigger decides overlap and immutability; its errors reach
 * the admin through databaseRefusal (lib/rules/review.ts). Every change writes
 * a RuleHistory row in the same transaction.
 */
import { randomUUID } from 'node:crypto'

import { prisma } from '@/lib/db'
import { getOrgId } from '@/lib/tenant-context'

import { validateRule, type RuleInput } from './review'
import { rulesFirstStates } from './scope'

/** What these queries need of the client or a transaction. */
type Tx = Pick<typeof prisma, '$queryRawUnsafe' | '$executeRawUnsafe'>

export interface RuleRowView {
  id: string
  ruleTableId: string | null
  documentId: string
  parameter: string
  useType: string
  terrain: string | null
  plotAreaRange: string | null
  roadWidthRange: string | null
  otherConditions: Record<string, unknown> | null
  value: string | null
  valueText: string | null
  unitPrinted: string | null
  unitSi: string
  page: number
  originalText: string
  originalLanguage: string | null
  effectiveFrom: string | null
  effectiveTo: string | null
  supersedesRuleId: string | null
  reviewStatus: string
  reviewedBy: string | null
  reviewedAt: Date | null
  createdAt: Date
  version: number
}

const RULE_COLS = `"id", "ruleTableId", "documentId", "parameter", "useType", "terrain",
  "plotAreaRange"::text AS "plotAreaRange", "roadWidthRange"::text AS "roadWidthRange", "otherConditions",
  "value"::text AS "value", "valueText", "unitPrinted", "unitSi", "page", "originalText", "originalLanguage",
  to_char("effectiveFrom", 'YYYY-MM-DD') AS "effectiveFrom", to_char("effectiveTo", 'YYYY-MM-DD') AS "effectiveTo",
  "supersedesRuleId", "reviewStatus", "reviewedBy", "reviewedAt", "createdAt", "version"`

let readyCache: { ok: boolean; until: number } | null = null

/** Are the rules tables and the review columns (2026-12-09-rule-history.sql) in place? */
export async function rulesReviewReady(): Promise<boolean> {
  if (readyCache && readyCache.until > Date.now()) return readyCache.ok
  const rows = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
    `SELECT count(*) AS n FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND ((table_name = 'Rule' AND column_name = 'version') OR (table_name = 'RuleTable' AND column_name = 'version')
          OR (table_name = 'RuleHistory' AND column_name = 'id'))`,
  )
  const ok = Number(rows[0]?.n ?? 0) === 3
  readyCache = { ok, until: Date.now() + (ok ? 10 * 60_000 : 30_000) }
  return ok
}

export async function listRules(documentId: string): Promise<{ tables: unknown[]; rules: RuleRowView[] }> {
  const org = getOrgId()
  const [tables, rules] = await Promise.all([
    prisma.$queryRawUnsafe<unknown[]>(
      `SELECT "id", "documentId", "pageFrom", "pageTo", "title", "parameterKinds", "notes", "reviewStatus", "createdAt", "version"
         FROM "RuleTable" WHERE "organizationId" = $1 AND "documentId" = $2 ORDER BY "pageFrom", "createdAt"`, org, documentId),
    prisma.$queryRawUnsafe<RuleRowView[]>(
      `SELECT ${RULE_COLS} FROM "Rule" WHERE "organizationId" = $1 AND "documentId" = $2
        ORDER BY "parameter", "useType", lower("plotAreaRange") NULLS FIRST, lower("roadWidthRange") NULLS FIRST, "createdAt"`, org, documentId),
  ])
  return { tables, rules }
}

/** Documents with their rule counts by review status, for the picker. */
export async function documentsWithRules(q: string | null): Promise<unknown[]> {
  return prisma.$queryRawUnsafe<unknown[]>(
    `SELECT d."id", d."fileName", d."jurisdictionState", d."docType", d."status", d."reviewStatus", d."year",
            count(r."id") FILTER (WHERE r."reviewStatus" = 'proposed')::int AS "proposed",
            count(r."id") FILTER (WHERE r."reviewStatus" = 'approved')::int AS "approved"
       FROM "RagDocument" d LEFT JOIN "Rule" r ON r."documentId" = d."id" AND r."organizationId" = d."organizationId"
      WHERE d."organizationId" = $1 AND d."collection" = 'bylaws'
        AND ($2::text IS NULL OR d."fileName" ILIKE '%' || $2 || '%' OR d."jurisdictionState" ILIKE '%' || $2 || '%')
      GROUP BY d."id"
      ORDER BY array_position($3::text[], lower(d."jurisdictionState")) NULLS LAST,
               count(r."id") DESC, d."jurisdictionState" NULLS FIRST, d."fileName"
      LIMIT 200`,
    getOrgId(), q && q.trim() ? q.trim().slice(0, 100) : null,
    // Decision D-6: the first rules states head the queue.
    rulesFirstStates().map((st) => st.toLowerCase()),
  )
}

async function history(tx: Tx, h: { ruleId: string | null; ruleTableId: string | null; documentId: string; action: string; changedBy: string; change: unknown }) {
  await tx.$executeRawUnsafe(
    `INSERT INTO "RuleHistory" ("id", "organizationId", "ruleId", "ruleTableId", "documentId", "action", "changedBy", "change")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    randomUUID(), getOrgId(), h.ruleId, h.ruleTableId, h.documentId, h.action, h.changedBy, JSON.stringify(h.change ?? {}),
  )
}

/** One rule; `lock` (inside a transaction) holds the row until commit. */
async function getRule(tx: Tx, id: string, lock = false): Promise<RuleRowView | null> {
  const rows = await tx.$queryRawUnsafe<RuleRowView[]>(
    `SELECT ${RULE_COLS} FROM "Rule" WHERE "organizationId" = $1 AND "id" = $2${lock ? ' FOR UPDATE' : ''}`, getOrgId(), id)
  return rows[0] ?? null
}

async function insertRule(tx: Tx, id: string, documentId: string, v: RuleInput, supersedesRuleId: string | null): Promise<void> {
  await tx.$executeRawUnsafe(
    `INSERT INTO "Rule" ("id", "organizationId", "ruleTableId", "documentId", "parameter", "useType", "terrain",
        "plotAreaRange", "roadWidthRange", "otherConditions", "value", "valueText", "unitPrinted", "unitSi", "page",
        "originalText", "originalLanguage", "effectiveFrom", "effectiveTo", "supersedesRuleId", "reviewStatus")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::numrange, $9::numrange, $10::jsonb, $11::numeric, $12, $13, $14, $15, $16, $17, $18::date, $19::date, $20, 'proposed')`,
    id, getOrgId(), v.ruleTableId, documentId, v.parameter, v.useType, v.terrain,
    v.plotAreaRange, v.roadWidthRange, v.otherConditions ? JSON.stringify(v.otherConditions) : null,
    v.value === null ? null : String(v.value), v.valueText, v.unitPrinted, v.unitSi, v.page,
    v.originalText, v.originalLanguage, v.effectiveFrom, v.effectiveTo, supersedesRuleId,
  )
}

export type RuleOutcome = { ok: true; rule: RuleRowView | null } | { ok: false; status: number; error: string }

/** Add a proposed row to a document (approved registry document or not). */
export async function createRule(documentId: string, input: Record<string, unknown>, userId: string): Promise<RuleOutcome> {
  const v = validateRule(input)
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  const doc = await prisma.ragDocument.findFirst({ where: { id: documentId }, select: { id: true } })
  if (!doc) return { ok: false, status: 404, error: 'Document not found' }
  const id = randomUUID()
  await prisma.$transaction(async (tx) => {
    await insertRule(tx, id, documentId, v.value, null)
    await history(tx, { ruleId: id, ruleTableId: v.value.ruleTableId, documentId, action: 'create', changedBy: userId, change: { after: v.value } })
  })
  return { ok: true, rule: await getRule(prisma, id) }
}

/** Fields of a stored row in the shape validateRule reads. */
function asInput(r: RuleRowView): Record<string, unknown> {
  return { ...r, value: r.value, plotAreaRange: r.plotAreaRange, roadWidthRange: r.roadWidthRange }
}

/** Edit a proposed row at `version` (approved rows change only by supersede). */
export async function editRule(id: string, version: number, fields: Record<string, unknown>, userId: string): Promise<RuleOutcome> {
  return prisma.$transaction(async (tx) => {
    const cur = await getRule(tx, id, true)
    if (!cur) return { ok: false, status: 404, error: 'Rule not found' }
    if (cur.version !== version) return { ok: false, status: 409, error: 'Someone else changed this rule. Reload and try again.' }
    if (cur.reviewStatus !== 'proposed') return { ok: false, status: 409, error: `A ${cur.reviewStatus} rule cannot be edited; add a row that supersedes it` }
    const v = validateRule({ ...asInput(cur), ...fields })
    if (!v.ok) return { ok: false, status: 400, error: v.error }
    const n = await tx.$executeRawUnsafe(
      `UPDATE "Rule" SET "ruleTableId" = $3, "parameter" = $4, "useType" = $5, "terrain" = $6, "plotAreaRange" = $7::numrange,
          "roadWidthRange" = $8::numrange, "otherConditions" = $9::jsonb, "value" = $10::numeric, "valueText" = $11, "unitPrinted" = $12,
          "unitSi" = $13, "page" = $14, "originalText" = $15, "originalLanguage" = $16, "effectiveFrom" = $17::date, "effectiveTo" = $18::date,
          "version" = "version" + 1
        WHERE "organizationId" = $1 AND "id" = $2 AND "version" = $19 AND "reviewStatus" = 'proposed'`,
      getOrgId(), id, v.value.ruleTableId, v.value.parameter, v.value.useType, v.value.terrain, v.value.plotAreaRange,
      v.value.roadWidthRange, v.value.otherConditions ? JSON.stringify(v.value.otherConditions) : null,
      v.value.value === null ? null : String(v.value.value), v.value.valueText, v.value.unitPrinted, v.value.unitSi, v.value.page,
      v.value.originalText, v.value.originalLanguage, v.value.effectiveFrom, v.value.effectiveTo, version,
    )
    if (n === 0) return { ok: false, status: 409, error: 'Someone else changed this rule. Reload and try again.' }
    await history(tx, { ruleId: id, ruleTableId: v.value.ruleTableId, documentId: cur.documentId, action: 'edit', changedBy: userId, change: { before: cur, after: v.value } })
    return { ok: true, rule: await getRule(tx, id) }
  })
}

/**
 * Approve or reject a proposed row. Approving a row that supersedes an
 * approved one marks the old one superseded in the same transaction, so the
 * overlap check sees only the new row. The trigger's refusal rolls back both.
 */
export async function reviewRule(id: string, version: number, decision: 'approve' | 'reject', userId: string, note: string | null): Promise<RuleOutcome> {
  return prisma.$transaction(async (tx) => {
    const cur = await getRule(tx, id, true)
    if (!cur) return { ok: false, status: 404, error: 'Rule not found' }
    if (cur.version !== version) return { ok: false, status: 409, error: 'Someone else changed this rule. Reload and try again.' }
    if (cur.reviewStatus !== 'proposed') return { ok: false, status: 409, error: `This rule is already ${cur.reviewStatus}` }
    if (decision === 'reject' && !note) return { ok: false, status: 400, error: 'Say why the row is rejected' }
    if (decision === 'approve' && cur.supersedesRuleId) {
      const old = await getRule(tx, cur.supersedesRuleId, true)
      if (old && old.reviewStatus === 'approved') {
        await tx.$executeRawUnsafe(
          `UPDATE "Rule" SET "reviewStatus" = 'superseded', "version" = "version" + 1 WHERE "organizationId" = $1 AND "id" = $2`, getOrgId(), old.id)
        await history(tx, { ruleId: old.id, ruleTableId: old.ruleTableId, documentId: old.documentId, action: 'supersede', changedBy: userId, change: { reviewStatus: ['approved', 'superseded'], by: id } })
      }
    }
    const status = decision === 'approve' ? 'approved' : 'rejected'
    await tx.$executeRawUnsafe(
      `UPDATE "Rule" SET "reviewStatus" = $3, "reviewedBy" = $4, "reviewedAt" = now(), "version" = "version" + 1
        WHERE "organizationId" = $1 AND "id" = $2 AND "version" = $5`,
      getOrgId(), id, status, userId, version,
    )
    await history(tx, { ruleId: id, ruleTableId: cur.ruleTableId, documentId: cur.documentId, action: decision, changedBy: userId, change: { reviewStatus: ['proposed', status], note } })
    return { ok: true, rule: await getRule(tx, id) }
  })
}

/** Start a replacement for an approved row: a proposed copy with the changes, pointing at it. */
export async function supersedeRule(id: string, fields: Record<string, unknown>, userId: string): Promise<RuleOutcome> {
  const old = await getRule(prisma, id)
  if (!old) return { ok: false, status: 404, error: 'Rule not found' }
  if (old.reviewStatus !== 'approved') return { ok: false, status: 409, error: 'Only an approved rule can be superseded; edit the proposed row instead' }
  const v = validateRule({ ...asInput(old), ...fields })
  if (!v.ok) return { ok: false, status: 400, error: v.error }
  const newId = randomUUID()
  await prisma.$transaction(async (tx) => {
    await insertRule(tx, newId, old.documentId, v.value, old.id)
    await history(tx, { ruleId: newId, ruleTableId: v.value.ruleTableId, documentId: old.documentId, action: 'create', changedBy: userId, change: { supersedes: old.id, after: v.value } })
  })
  return { ok: true, rule: await getRule(prisma, newId) }
}

/** Add a rule table (the page range a set of rows comes from). */
export async function createRuleTable(documentId: string, input: Record<string, unknown>, userId: string): Promise<{ ok: true; id: string } | { ok: false; status: number; error: string }> {
  const pageFrom = Number(input.pageFrom)
  const pageTo = Number(input.pageTo ?? input.pageFrom)
  if (!Number.isInteger(pageFrom) || !Number.isInteger(pageTo) || pageFrom < 1 || pageTo < pageFrom) return { ok: false, status: 400, error: 'Pages must be numbers, from <= to' }
  const title = typeof input.title === 'string' ? input.title.trim().slice(0, 300) || null : null
  const notes = typeof input.notes === 'string' ? input.notes.trim().slice(0, 2000) || null : null
  const kinds = Array.isArray(input.parameterKinds) ? (input.parameterKinds as unknown[]).filter((k): k is string => typeof k === 'string').slice(0, 20) : []
  const doc = await prisma.ragDocument.findFirst({ where: { id: documentId }, select: { id: true } })
  if (!doc) return { ok: false, status: 404, error: 'Document not found' }
  const id = randomUUID()
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      `INSERT INTO "RuleTable" ("id", "organizationId", "documentId", "pageFrom", "pageTo", "title", "parameterKinds", "notes")
       VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8)`, id, getOrgId(), documentId, pageFrom, pageTo, title, kinds, notes)
    await history(tx, { ruleId: null, ruleTableId: id, documentId, action: 'table_create', changedBy: userId, change: { pageFrom, pageTo, title, parameterKinds: kinds, notes } })
  })
  return { ok: true, id }
}

export async function ruleHistory(documentId: string): Promise<unknown[]> {
  return prisma.$queryRawUnsafe<unknown[]>(
    `SELECT h."id", h."ruleId", h."ruleTableId", h."action", h."changedBy", u."name" AS "changedByName", h."change", h."createdAt"
       FROM "RuleHistory" h LEFT JOIN "User" u ON u."id" = h."changedBy"
      WHERE h."organizationId" = $1 AND h."documentId" = $2 ORDER BY h."createdAt" DESC LIMIT 100`, getOrgId(), documentId)
}
