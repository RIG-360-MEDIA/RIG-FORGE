/**
 * Storage for the registry review screen (plan S1.4.3). Every change runs in
 * one transaction: version-checked update, optional columns (when present),
 * then a RagDocumentHistory row. Tenant-scoped by lib/db.ts.
 */
import { randomUUID } from 'node:crypto'

import { Prisma } from '@prisma/client'

import { prisma } from '@/lib/db'
import { getOrgId } from '@/lib/tenant-context'

import { applyApprovedWatchLink } from './watch-store'
import { OPTIONAL_COLUMNS, acceptBlocker, validatePatch, type DocValues, type FieldChange, type ListFilters, type OptionalColumn } from './review'

const COLS_TTL_MS = 5 * 60_000
let colsCache: { cols: OptionalColumn[]; until: number } | null = null

/** Which optional columns (familyId, dateSource) exist in this database. */
export async function optionalColumns(): Promise<OptionalColumn[]> {
  if (colsCache && colsCache.until > Date.now()) return colsCache.cols
  const rows = await prisma.$queryRawUnsafe<Array<{ column_name: string }>>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'RagDocument' AND column_name = ANY($1::text[])`,
    [...OPTIONAL_COLUMNS],
  )
  const cols = rows.map((r) => r.column_name as OptionalColumn)
  colsCache = { cols, until: Date.now() + COLS_TTL_MS }
  return cols
}

/** Optional column values for some documents: id -> {familyId?, dateSource?}. */
export async function optionalValues(ids: string[], cols: OptionalColumn[]): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>()
  if (!ids.length || !cols.length) return out
  // Column names come from the fixed OPTIONAL_COLUMNS list, never from input.
  const select = cols.map((c) => `"${c}"::text AS "${c}"`).join(', ')
  const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `SELECT "id", ${select} FROM "RagDocument" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`,
    getOrgId(), ids,
  )
  for (const r of rows) out.set(String(r.id), r)
  return out
}

export function whereFor(f: ListFilters): Prisma.RagDocumentWhereInput {
  const where: Prisma.RagDocumentWhereInput = {}
  if (f.state === 'national') where.jurisdictionState = null
  else if (f.state) where.jurisdictionState = f.state
  if (f.docType) where.docType = f.docType
  if (f.status) where.status = f.status
  if (f.reviewStatus) where.reviewStatus = f.reviewStatus
  if (f.missingDate) { where.gazetteDate = null; where.effectiveFrom = null }
  // Watcher rows: still in quarantine (server "watch"), or promoted to the NAS (evidence.watch kept).
  if (f.watched) where.AND = [{ OR: [{ server: 'watch' }, { evidence: { path: ['watch', 'sourceId'], not: Prisma.AnyNull } }] }]
  if (f.q) where.OR = [{ fileName: { contains: f.q, mode: 'insensitive' } }, { path: { contains: f.q, mode: 'insensitive' } }, { title: { contains: f.q, mode: 'insensitive' } }]
  return where
}

export type ChangeAction = 'edit' | 'accept' | 'reject'

/** Thrown inside the transaction so earlier writes roll back. */
class StaleVersionError extends Error {}

export type ChangeOutcome =
  | { ok: true; doc: DocValues; change: FieldChange }
  | { ok: false; status: number; error: string }

/**
 * Edit, accept or reject one document at `version`. Accept may carry edits
 * (made and accepted in one step); reject needs a reason.
 */
export async function changeDocument(args: {
  id: string
  version: number
  action: ChangeAction
  fields: Record<string, unknown>
  reason: string | null
  userId: string
}): Promise<ChangeOutcome> {
  const cols = await optionalColumns()
  try {
    return await changeInTransaction(args, cols)
  } catch (err) {
    if (err instanceof StaleVersionError) return { ok: false, status: 409, error: 'Someone else changed this document. Reload it and try again.' }
    throw err
  }
}

async function changeInTransaction(
  args: { id: string; version: number; action: ChangeAction; fields: Record<string, unknown>; reason: string | null; userId: string },
  cols: OptionalColumn[],
): Promise<ChangeOutcome> {
  return prisma.$transaction(async (tx) => {
    const row = await tx.ragDocument.findFirst({ where: { id: args.id } })
    if (!row) return { ok: false, status: 404, error: 'Document not found' }
    if (row.version !== args.version) return { ok: false, status: 409, error: 'Someone else changed this document. Reload it and try again.' }
    const extra = cols.length ? (await optionalValues([row.id], cols)).get(row.id) ?? {} : {}
    const current: DocValues = { ...row, ...extra }

    const patch = validatePatch(args.fields, current, cols)
    if (!patch.ok) return { ok: false, status: 400, error: patch.error }
    const after: DocValues = { ...current, ...Object.fromEntries(Object.entries(patch.change).map(([k, [, v]]) => [k, v])) }
    for (const link of ['supersedesId', 'inheritsFromId', 'amendsId'] as const) {
      const target = patch.change[link]?.[1]
      if (typeof target === 'string' && !(await tx.ragDocument.findFirst({ where: { id: target }, select: { id: true } }))) {
        return { ok: false, status: 400, error: `${link}: no document with that id` }
      }
    }

    const change: FieldChange = { ...patch.change }
    const data: Record<string, unknown> = { ...patch.data }
    if (args.action === 'accept') {
      const blocker = acceptBlocker(after)
      if (blocker) return { ok: false, status: 400, error: blocker }
      if (row.reviewStatus !== 'approved') change.reviewStatus = [row.reviewStatus, 'approved']
      Object.assign(data, { reviewStatus: 'approved', reviewedBy: args.userId, reviewedAt: new Date() })
    } else if (args.action === 'reject') {
      if (!args.reason) return { ok: false, status: 400, error: 'Say why the proposal is rejected' }
      if (row.reviewStatus !== 'rejected') change.reviewStatus = [row.reviewStatus, 'rejected']
      Object.assign(data, { reviewStatus: 'rejected', reviewedBy: args.userId, reviewedAt: new Date() })
    } else if (row.reviewStatus === 'approved' && Object.keys(change).length) {
      // Editing an approved row sends it back for review: answers use only
      // approved rows, so a changed fact must be approved again.
      change.reviewStatus = ['approved', 'proposed']
      Object.assign(data, { reviewStatus: 'proposed', reviewedBy: null, reviewedAt: null })
    }
    if (!Object.keys(change).length) return { ok: false, status: 400, error: 'Nothing changed' }

    // Optional columns first: a new date needs its dateSource in place before
    // the date itself is written (RagDocument_date_has_source).
    for (const [col, value] of Object.entries(patch.optional)) {
      await tx.$executeRawUnsafe(`UPDATE "RagDocument" SET "${col}" = $1 WHERE "id" = $2 AND "organizationId" = $3 AND "version" = $4`, value, row.id, getOrgId(), args.version)
    }
    const n = await tx.ragDocument.updateMany({ where: { id: row.id, version: args.version }, data: { ...data, version: { increment: 1 } } })
    if (n.count === 0) throw new StaleVersionError()
    await tx.ragDocumentHistory.create({
      data: { id: randomUUID(), documentId: row.id, changedBy: args.userId, change: JSON.parse(JSON.stringify(change)), reason: args.reason ?? `${args.action} in registry review` },
    })
    if (args.action === 'accept' && row.reviewStatus !== 'approved') {
      // A watched file (server "watch"): only now does the older version it
      // supersedes or amends change, with its own history row.
      const from = after.effectiveFrom
      await applyApprovedWatchLink(tx, {
        id: row.id, server: row.server, fileName: row.fileName,
        supersedesId: (after.supersedesId as string | null) ?? null, amendsId: (after.amendsId as string | null) ?? null,
        effectiveFrom: from instanceof Date ? from : typeof from === 'string' && from ? new Date(`${from.slice(0, 10)}T00:00:00Z`) : null,
      }, args.userId, cols.includes('amendsId'))
    }
    const saved = await tx.ragDocument.findFirst({ where: { id: row.id } })
    return { ok: true, doc: { ...(saved ?? row), ...extra, ...patch.optional } as DocValues, change }
  })
}

export interface BulkResult { id: string; ok: boolean; error?: string }

/** Accept many rows as they stand (no edits); each checked on its own. */
export async function bulkAccept(items: Array<{ id: string; version: number }>, userId: string, reason: string | null): Promise<BulkResult[]> {
  const out: BulkResult[] = []
  for (const it of items) {
    try {
      const r = await changeDocument({ id: it.id, version: it.version, action: 'accept', fields: {}, reason: reason ?? 'bulk accept', userId })
      out.push(r.ok ? { id: it.id, ok: true } : { id: it.id, ok: false, error: r.error })
    } catch (err) {
      console.error('[registry bulk-accept]', it.id, err instanceof Error ? err.message.slice(0, 200) : err)
      out.push({ id: it.id, ok: false, error: 'Could not save' })
    }
  }
  return out
}
