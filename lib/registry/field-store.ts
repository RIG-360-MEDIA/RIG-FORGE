/**
 * Storage for the field review queue (plan P2 ST2.03.03, AR2-05). Every change
 * runs in one transaction: version-checked update of the RagFieldValue row
 * (stale version -> 409), at most one approved value per document field (an
 * accept sends the previous approved value back to proposed), and a
 * RagDocumentHistory row. The RagDocument row itself is not changed: approved
 * field values are what REGISTRY_APPROVAL_V2 and the projection read.
 * Tenant-scoped by lib/db.ts.
 */
import { randomUUID } from 'node:crypto'

import { Prisma } from '@prisma/client'

import { prisma } from '@/lib/db'
import { getOrgId } from '@/lib/tenant-context'

import { parseFieldValue, priorityOf, valueHash, type QueueFilters } from './fields'

const PAGE_SIZE = 50

export interface QueueItem {
  id: string; documentId: string; field: string; value: unknown; source: string; sourceSpan: unknown; confidence: number | null
  reviewStatus: string; reviewNote: string | null; reviewedBy: string | null; reviewedAt: Date | null; version: number; priority: number
  fileName: string | null; server: string | null; path: string | null
}

/** One page of the queue: hard-filter fields first, then the least sure proposals, then by document. */
export async function listQueue(f: QueueFilters): Promise<{ items: QueueItem[]; total: number; counts: Record<string, number> }> {
  const org = getOrgId()
  const where = [`v."organizationId" = $1`, `v."reviewStatus" = $2`]
  const params: unknown[] = [org, f.status]
  if (f.field) { params.push(f.field); where.push(`v."field" = $${params.length}`) }
  if (f.documentId) { params.push(f.documentId); where.push(`v."documentId" = $${params.length}`) }
  const order = `CASE WHEN v."field" IN ('jurisdictionState', 'instrumentKind', 'status') THEN 1
                      WHEN v."field" IN ('jurisdictionCity', 'docType', 'effectiveFrom', 'validDuring', 'workId') THEN 2 ELSE 3 END,
                 v."confidence" ASC NULLS FIRST, v."documentId", v."field", v."id"`
  const rows = await prisma.$queryRawUnsafe<Array<Omit<QueueItem, 'priority'>>>(
    `SELECT v."id", v."documentId", v."field", v."value", v."source", v."sourceSpan", v."confidence", v."reviewStatus", v."reviewNote",
            v."reviewedBy", v."reviewedAt", v."version", d."fileName", d."server", d."path"
       FROM "RagFieldValue" v LEFT JOIN "RagDocument" d ON d."id" = v."documentId" AND d."organizationId" = v."organizationId"
      WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${PAGE_SIZE} OFFSET ${(f.page - 1) * PAGE_SIZE}`,
    ...params,
  )
  const total = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM "RagFieldValue" v WHERE ${where.join(' AND ')}`, ...params)
  const byStatus: Array<{ reviewStatus: string; _count: { _all: number } }> = await prisma.ragFieldValue.groupBy({ by: ['reviewStatus'], _count: { _all: true } })
  return {
    items: rows.map((r) => ({ ...r, priority: priorityOf(r.field) })),
    total: total[0]?.n ?? 0,
    counts: Object.fromEntries(byStatus.map((b) => [b.reviewStatus, b._count._all])),
  }
}

export type FieldAction = 'accept' | 'edit' | 'reject'
export type FieldOutcome = { ok: true; item: Record<string, unknown> } | { ok: false; status: number; error: string }

class StaleVersionError extends Error {}
const STALE = 'Someone else changed this value. Reload and try again.'

/** Accept, edit (store the person's value, approved) or reject one proposal at `version`. */
export async function changeField(args: { id: string; version: number; action: FieldAction; value?: unknown; reason: string | null; userId: string }): Promise<FieldOutcome> {
  if (args.action === 'reject' && !args.reason) return { ok: false, status: 400, error: 'Say why the proposal is rejected' }
  try {
    return await prisma.$transaction((tx) => change(tx, args))
  } catch (err) {
    if (err instanceof StaleVersionError) return { ok: false, status: 409, error: STALE }
    throw err
  }
}

type Tx = Omit<typeof prisma, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>

async function change(tx: Tx, args: { id: string; version: number; action: FieldAction; value?: unknown; reason: string | null; userId: string }): Promise<FieldOutcome> {
  const row = await tx.ragFieldValue.findFirst({ where: { id: args.id } })
  if (!row) return { ok: false, status: 404, error: 'Proposal not found' }
  if (row.version !== args.version) return { ok: false, status: 409, error: STALE }
  const now = new Date()
  const before = await tx.ragFieldValue.findFirst({ where: { documentId: row.documentId, field: row.field, reviewStatus: 'approved' } })
  const bump = async (id: string, version: number, data: Prisma.RagFieldValueUpdateManyMutationInput) => {
    const n = await tx.ragFieldValue.updateMany({ where: { id, version }, data: { ...data, version: { increment: 1 }, updatedAt: now } })
    if (n.count === 0) throw new StaleVersionError()
  }
  // The value approved until now goes back to proposed (one approved value per field).
  const demote = async (keepId: string | null) => {
    if (before && before.id !== keepId && before.id !== row.id) {
      await bump(before.id, before.version, { reviewStatus: 'proposed', reviewedBy: null, reviewedAt: null, reviewNote: `replaced by a review on ${now.toISOString().slice(0, 10)}` })
    }
  }
  // The field's approved value before and after this change (the history row).
  const was: unknown = before?.value ?? null
  let after: unknown = was
  let saved: Record<string, unknown>
  if (args.action === 'accept') {
    await demote(row.id)
    after = row.value
    await bump(row.id, row.version, { reviewStatus: 'approved', reviewedBy: args.userId, reviewedAt: now, reviewNote: args.reason })
    saved = { ...row, reviewStatus: 'approved', reviewedBy: args.userId, reviewedAt: now, version: row.version + 1 }
  } else if (args.action === 'reject') {
    if (row.reviewStatus === 'approved') after = null
    await bump(row.id, row.version, { reviewStatus: 'rejected', reviewedBy: args.userId, reviewedAt: now, reviewNote: args.reason })
    saved = { ...row, reviewStatus: 'rejected', version: row.version + 1 }
  } else {
    const parsed = parseFieldValue(row.field, args.value)
    if (!parsed.ok) return { ok: false, status: 400, error: parsed.error }
    after = parsed.value
    const hash = valueHash(parsed.value)
    const existing = await tx.ragFieldValue.findFirst({ where: { documentId: row.documentId, field: row.field, source: 'manual', valueHash: hash } })
    await demote(existing?.id ?? null)
    await bump(row.id, row.version, { reviewStatus: 'rejected', reviewedBy: args.userId, reviewedAt: now, reviewNote: `edited: ${args.reason ?? 'value corrected by the reviewer'}`.slice(0, 1000) })
    const json = parsed.value as Prisma.InputJsonValue
    if (existing) {
      await bump(existing.id, existing.version, { reviewStatus: 'approved', reviewedBy: args.userId, reviewedAt: now, reviewNote: args.reason })
      saved = { ...existing, reviewStatus: 'approved', version: existing.version + 1 }
    } else {
      saved = await tx.ragFieldValue.create({
        data: {
          id: randomUUID(), organizationId: getOrgId(), documentId: row.documentId, field: row.field, value: json, valueHash: hash, source: 'manual',
          confidence: 1, reviewStatus: 'approved', reviewNote: args.reason, extractedBy: args.userId, reviewedBy: args.userId, reviewedAt: now,
        },
      }) as unknown as Record<string, unknown>
    }
  }
  await tx.ragDocumentHistory.create({
    data: {
      id: randomUUID(), organizationId: getOrgId(), documentId: row.documentId, changedBy: args.userId,
      change: JSON.parse(JSON.stringify({ [`field:${row.field}`]: [was, after ?? null] })),
      reason: `${args.action} in field review${args.reason ? `: ${args.reason}` : ''}`.slice(0, 1000),
    },
  })
  return { ok: true, item: saved }
}
