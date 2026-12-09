/**
 * Project approvals: access and database. Admins see every project's
 * approvals; other staff see and update those of projects they belong to or
 * lead. External (client / supplier) accounts never do. Every change is
 * written to ProjectApprovalEvent with who and what changed.
 */
import { type NextRequest } from 'next/server'

import { errorResponse } from '@/lib/api-helpers'
import { getTokenFromCookies, isAdminRole, verifyToken } from '@/lib/auth'
import { authenticateActive } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { orgHasFeature } from '@/lib/org-features'
import { isMemberOfProject } from '@/lib/projects'

import { type ApprovalInput } from './rules'

export async function approvalsGuard(request: NextRequest, projectId: string):
  Promise<{ userId: string; project: { id: string; name: string; leadId: string | null } } | { response: Response }> {
  const token = getTokenFromCookies(request)
  const claims = token ? verifyToken(token) : null
  const caller = await authenticateActive(request)
  if (!claims || !caller) return { response: errorResponse('Authentication required', 401) }
  if (claims.isExternal) return { response: errorResponse('Approvals are for the firm only', 403) }
  if (!orgHasFeature(claims.organizationId, 'approvals')) return { response: errorResponse('Not available for this company', 403) }
  const project = await prisma.project.findFirst({ where: { id: projectId, isActive: true }, select: { id: true, name: true, leadId: true } })
  if (!project) return { response: errorResponse('Project not found', 404) }
  if (!isAdminRole(caller.role) && project.leadId !== caller.userId && !(await isMemberOfProject(caller.userId, projectId))) {
    return { response: errorResponse('Only the project team can see its approvals', 403) }
  }
  return { userId: caller.userId, project }
}

const FIELDS = ['kind', 'title', 'authority', 'referenceNo', 'status', 'appliedOn', 'decidedOn', 'validUntil', 'nextActionOn', 'note'] as const

function plain(v: unknown): unknown {
  return v instanceof Date ? v.toISOString().slice(0, 10) : v ?? null
}

/** Fields that differ: { field: [was, now] }. */
export function changeOf(before: Partial<Record<(typeof FIELDS)[number], unknown>> | null, after: ApprovalInput): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {}
  for (const f of FIELDS) {
    const a = plain(before?.[f]), b = plain(after[f])
    if (JSON.stringify(a) !== JSON.stringify(b)) out[f] = [a, b]
  }
  return out
}

export async function listApprovals(projectId: string) {
  const [items, events] = await Promise.all([
    prisma.projectApproval.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } }),
    prisma.projectApprovalEvent.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, take: 500 }),
  ])
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(events.map((e) => e.userId))] } }, select: { id: true, name: true } })
  const names = new Map(users.map((u) => [u.id, u.name]))
  return { items, events: events.map((e) => ({ ...e, userName: names.get(e.userId) ?? null })) }
}

export async function createApproval(projectId: string, userId: string, v: ApprovalInput, eventNote: string | null) {
  return prisma.$transaction(async (tx) => {
    const row = await tx.projectApproval.create({ data: { projectId, ...v, createdBy: userId, updatedBy: userId } })
    await tx.projectApprovalEvent.create({ data: { approvalId: row.id, projectId, userId, status: v.status, change: changeOf(null, v) as object, note: eventNote } })
    return row
  })
}

/** Update; the reminder key is cleared when the validity or next-step date changes, so a renewal is reminded again. */
export async function updateApproval(projectId: string, approvalId: string, userId: string, v: ApprovalInput, eventNote: string | null) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.projectApproval.findFirst({ where: { id: approvalId, projectId } })
    if (!before) return null
    const change = changeOf(before, v)
    if (Object.keys(change).length === 0 && !eventNote) return before
    const resetReminder = 'validUntil' in change || 'nextActionOn' in change || 'status' in change
    const row = await tx.projectApproval.update({ where: { id: approvalId }, data: { ...v, updatedBy: userId, ...(resetReminder && { lastReminder: null }) } })
    await tx.projectApprovalEvent.create({ data: { approvalId, projectId, userId, status: v.status, change: change as object, note: eventNote } })
    return row
  })
}
