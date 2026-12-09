/**
 * Audit timeline (feature 12): one newest-first list of every recorded admin
 * change, read from the tables that already keep history plus the new admin
 * audit log. Nothing is copied; each source is read where it lives.
 *
 * Sources: AdminAuditLog (people, roles, onboarding, erasure), RagDocumentHistory
 * (registry), RuleHistory (bylaw rules, raw SQL table), NasFolderPolicyHistory
 * (folder access), PaymentAuditLog (fees and receipts), AssistantAuditLog
 * (actions Forgie ran after a person confirmed them).
 */
import { prisma } from '@/lib/db'
import { getOrgId, withoutOrgScope } from '@/lib/tenant-context'
import { isMissingTableError } from '@/lib/admin/require-admin'

export type AuditSource = 'admin' | 'registry' | 'rules' | 'folders' | 'payments' | 'assistant'
export const AUDIT_SOURCES: AuditSource[] = ['admin', 'registry', 'rules', 'folders', 'payments', 'assistant']

export interface AuditEvent {
  id: string
  source: AuditSource
  at: string
  actorId: string | null
  actorName: string | null
  action: string
  targetId: string | null
  summary: string
  before: unknown
  after: unknown
}

export interface TimelineQuery {
  sources: AuditSource[]
  actorId?: string | null
  targetId?: string | null
  /** ISO time; events strictly older than this (paging). */
  before?: string | null
  limit: number
}

/** Parses the query string; unknown sources are dropped, limit 1..200. */
export function parseTimelineQuery(p: URLSearchParams): TimelineQuery {
  const asked = (p.get('sources') ?? '').split(',').map((s) => s.trim()).filter((s): s is AuditSource => (AUDIT_SOURCES as string[]).includes(s))
  const before = p.get('before')
  const limit = Math.max(1, Math.min(200, Number(p.get('limit')) || 50))
  return {
    sources: asked.length ? asked : AUDIT_SOURCES,
    actorId: p.get('actor')?.slice(0, 64) || null,
    targetId: p.get('target')?.slice(0, 128) || null,
    before: before && !Number.isNaN(Date.parse(before)) ? new Date(before).toISOString() : null,
    limit,
  }
}

/** Merge per-source lists (each newest first) into one, newest first, cut to limit. Ties keep source order. */
export function mergeTimeline(lists: AuditEvent[][], limit: number): AuditEvent[] {
  return lists.flat().sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? 1 : -1)).slice(0, limit)
}

/** "approve" + {status:'approved'} style change objects into before/after pairs where the shape allows. */
export function splitChange(change: unknown): { before: unknown; after: unknown } {
  if (change && typeof change === 'object' && !Array.isArray(change)) {
    const c = change as Record<string, unknown>
    if ('before' in c || 'after' in c) return { before: c.before ?? null, after: c.after ?? null }
    const entries = Object.entries(c)
    // { field: [old, new] } form (rule history, e.g. reviewStatus: ["approved", "superseded"]);
    // other fields are kept as they are on the new side.
    if (entries.some(([, v]) => Array.isArray(v) && v.length === 2)) {
      const before: Record<string, unknown> = {}
      const after: Record<string, unknown> = {}
      for (const [k, v] of entries) {
        if (Array.isArray(v) && v.length === 2) { before[k] = v[0]; after[k] = v[1] } else after[k] = v
      }
      return { before, after }
    }
    // { field: { from, to } } form
    if (entries.length && entries.every(([, v]) => v && typeof v === 'object' && ('from' in (v as object) || 'to' in (v as object)))) {
      const before: Record<string, unknown> = {}
      const after: Record<string, unknown> = {}
      for (const [k, v] of entries) { before[k] = (v as { from?: unknown }).from; after[k] = (v as { to?: unknown }).to }
      return { before, after }
    }
  }
  return { before: null, after: change ?? null }
}

/**
 * The person's name; else, for a non-id value, the value itself: most registry
 * history rows were written by scripts that record a label ("proposer",
 * "claude-for-owner") rather than a user id (seen on the sandbox, 9 Dec).
 */
export function actorLabel(actorId: string | null, names: Map<string, string>): string | null {
  if (!actorId) return null
  const name = names.get(actorId)
  if (name) return name
  return /^c[a-z0-9]{20,}$/.test(actorId) ? null : `script: ${actorId}`
}

function oneLine(v: unknown, max = 160): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return (s ?? '').length > max ? s.slice(0, max) + '…' : s ?? ''
}

async function safe<T>(fn: () => Promise<T[]>): Promise<T[]> {
  try { return await fn() } catch (err) { if (isMissingTableError(err)) return []; throw err }
}

export async function readTimeline(q: TimelineQuery): Promise<AuditEvent[]> {
  const lt = q.before ? { lt: new Date(q.before) } : undefined
  const take = q.limit
  const want = new Set(q.sources)
  const lists: AuditEvent[][] = await Promise.all([
    want.has('admin') ? safe(async () => (await prisma.adminAuditLog.findMany({
      where: { ...(lt && { createdAt: lt }), ...(q.actorId && { actorId: q.actorId }), ...(q.targetId && { targetId: q.targetId }) },
      orderBy: { createdAt: 'desc' }, take,
    })).map((r): AuditEvent => ({ id: r.id, source: 'admin', at: r.createdAt.toISOString(), actorId: r.actorId, actorName: null, action: r.action, targetId: r.targetId, summary: r.summary, before: r.before, after: r.after }))) : [],
    want.has('registry') ? safe(async () => (await prisma.ragDocumentHistory.findMany({
      where: { ...(lt && { createdAt: lt }), ...(q.actorId && { changedBy: q.actorId }), ...(q.targetId && { documentId: q.targetId }) },
      orderBy: { createdAt: 'desc' }, take,
    })).map((r): AuditEvent => ({ id: r.id, source: 'registry', at: r.createdAt.toISOString(), actorId: r.changedBy, actorName: null, action: 'registry.change', targetId: r.documentId, summary: r.reason ? `Registry: ${oneLine(r.reason)}` : 'Registry document changed', ...splitChange(r.change) }))) : [],
    want.has('rules') ? safe(async () => (await prisma.$queryRawUnsafe<Array<{ id: string; documentId: string; ruleId: string | null; action: string; changedBy: string | null; change: unknown; createdAt: Date }>>(
      `SELECT "id", "documentId", "ruleId", "action", "changedBy", "change", "createdAt" FROM "RuleHistory"
        WHERE "organizationId" = $1 AND ($2::timestamp IS NULL OR "createdAt" < $2::timestamp)
          AND ($3::text IS NULL OR "changedBy" = $3) AND ($4::text IS NULL OR "documentId" = $4 OR "ruleId" = $4)
        ORDER BY "createdAt" DESC LIMIT ${take}`, getOrgId(), q.before, q.actorId ?? null, q.targetId ?? null,
    )).map((r): AuditEvent => ({ id: r.id, source: 'rules', at: new Date(r.createdAt).toISOString(), actorId: r.changedBy, actorName: null, action: `rule.${r.action}`, targetId: r.ruleId ?? r.documentId, summary: `Rule ${r.action.replace(/_/g, ' ')}`, ...splitChange(r.change) }))) : [],
    want.has('folders') ? safe(async () => (await prisma.nasFolderPolicyHistory.findMany({
      where: { ...(lt && { createdAt: lt }), ...(q.actorId && { changedBy: q.actorId }), ...(q.targetId && { policyId: q.targetId }) },
      orderBy: { createdAt: 'desc' }, take,
    })).map((r): AuditEvent => ({ id: r.id, source: 'folders', at: r.createdAt.toISOString(), actorId: r.changedBy, actorName: null, action: 'folder_policy.change', targetId: r.policyId, summary: 'Folder access changed', ...splitChange(r.change) }))) : [],
    want.has('payments') ? safe(async () => (await prisma.paymentAuditLog.findMany({
      where: { ...(lt && { createdAt: lt }), ...(q.actorId && { userId: q.actorId }), ...(q.targetId && { projectId: q.targetId }) },
      orderBy: { createdAt: 'desc' }, take,
    })).map((r): AuditEvent => ({ id: r.id, source: 'payments', at: r.createdAt.toISOString(), actorId: r.userId, actorName: null, action: `payment.${r.action}`, targetId: r.projectId, summary: `Payments: ${r.action.replace(/_/g, ' ')}`, before: null, after: r.detail }))) : [],
    want.has('assistant') ? safe(async () => (await prisma.assistantAuditLog.findMany({
      where: { ...(lt && { createdAt: lt }), ...(q.actorId && { userId: q.actorId }) },
      orderBy: { createdAt: 'desc' }, take,
    })).map((r): AuditEvent => ({ id: r.id, source: 'assistant', at: r.createdAt.toISOString(), actorId: r.userId, actorName: null, action: `assistant.${r.action}`, targetId: null, summary: `Forgie ran ${r.action.replace(/_/g, ' ')}${r.success ? '' : ' (failed)'}`, before: null, after: r.args }))) : [],
  ])
  const merged = mergeTimeline(lists, q.limit)
  const ids = [...new Set(merged.map((e) => e.actorId).filter((x): x is string => !!x))]
  // Names only, by the ids the scoped events already returned: the bylaws tables are filed under a
  // different organization id from the people who edit them, so an org-scoped lookup found no one.
  const users = ids.length ? await withoutOrgScope(() => prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) : []
  const names = new Map(users.map((u) => [u.id, u.name]))
  return merged.map((e) => ({ ...e, actorName: actorLabel(e.actorId, names) }))
}
