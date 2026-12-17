/**
 * Payment stages as tasks (Trijya issue "Payment incoming entries", 21 Aug 2026).
 *
 * Every stage of a project's payment schedule gets one 5-mark task: red and
 * high priority, assigned to the admin who set the payments up, filed under
 * the company's "Payments" category. It ticks itself off when the stage is
 * paid in full and reopens if a reversal makes it unpaid again. Renaming,
 * re-dating, archiving or restoring a stage follows into its task.
 *
 * Tasks are visible to the whole project team while payments are admin-only,
 * so a task carries the stage NAME and due date only: never an amount, a
 * receipt or a balance. The Payments tab stays the one place for money.
 *
 * Payments are the source of truth: a failure here is logged and never fails
 * the payment entry that triggered it (the next payment change retries).
 */
import type { TaskStatus } from '@prisma/client'

import { prisma } from '@/lib/db'
import { loadPaymentsSummary } from '@/lib/payments'
import { canBeAssigned } from '@/lib/projects'
import { findOrCreateCategory } from '@/lib/task-categories'
import { PAYMENT_POINTS } from '@/lib/tasks'
import { getOrgId } from '@/lib/tenant-context'
import type { PaymentsSummary, PhaseStatus } from '@/lib/payment-types'

const TITLE_PREFIX = 'Collect payment: '
const MAX_TITLE = 200
const CATEGORY_NAME = 'Payments'
const DESCRIPTION =
  'Added from the project\'s payment schedule. It ticks itself off when this stage is paid in full. ' +
  'Amounts and receipts are on the Payments tab (admins only).'

export interface StageForTask {
  id: string
  name: string
  dueDate: Date | null
  isActive: boolean
  status: PhaseStatus
  taskId: string | null
}

export interface LinkedTask {
  id: string
  title: string
  status: TaskStatus
  dueDate: Date | null
  isActive: boolean
}

export type TaskSyncOp =
  | { kind: 'create'; phaseId: string; title: string; dueDate: Date | null; status: TaskStatus }
  | { kind: 'update'; phaseId: string; taskId: string; data: Partial<Pick<LinkedTask, 'title' | 'status' | 'dueDate' | 'isActive'>> }

/** "Collect payment: <stage>", cut to the task title limit. No amounts, ever. */
export function paymentTaskTitle(stageName: string): string {
  return `${TITLE_PREFIX}${stageName.trim()}`.slice(0, MAX_TITLE)
}

const sameDay = (a: Date | null, b: Date | null) => (a === null || b === null ? a === b : a.getTime() === b.getTime())

/**
 * What to change so each stage's task matches the stage. Pure: no database.
 * `tasks` holds the linked tasks that still exist, by id.
 */
export function planPaymentTaskSync(stages: StageForTask[], tasks: Map<string, LinkedTask>): TaskSyncOp[] {
  const ops: TaskSyncOp[] = []
  for (const s of stages) {
    const t = s.taskId ? tasks.get(s.taskId) : undefined
    if (!t) {
      // No task yet (or someone deleted it for good): an active stage gets one.
      if (s.isActive) {
        ops.push({ kind: 'create', phaseId: s.id, title: paymentTaskTitle(s.name), dueDate: s.dueDate, status: s.status === 'PAID' ? 'DONE' : 'TODO' })
      }
      continue
    }
    const data: Extract<TaskSyncOp, { kind: 'update' }>['data'] = {}
    if (!s.isActive) {
      if (t.isActive) data.isActive = false
    } else {
      if (!t.isActive) data.isActive = true
      const title = paymentTaskTitle(s.name)
      if (t.title !== title) data.title = title
      if (!sameDay(t.dueDate, s.dueDate)) data.dueDate = s.dueDate
      if (s.status === 'PAID' && t.status !== 'DONE') data.status = 'DONE'
      // A reversal or a smaller payment: the stage is owed again.
      if (s.status !== 'PAID' && t.status === 'DONE') data.status = 'TODO'
    }
    if (Object.keys(data).length) ops.push({ kind: 'update', phaseId: s.id, taskId: t.id, data })
  }
  return ops
}

/**
 * Bring the project's payment tasks in line with its stages. Call after any
 * payment change, inside the request (company context set), with the admin
 * who made the change: new tasks are assigned to them.
 */
export async function syncPaymentTasks(projectId: string, actorUserId: string, summary?: PaymentsSummary): Promise<void> {
  try {
    const s = summary ?? (await loadPaymentsSummary(projectId))
    const statusById = new Map(s.phases.map((p) => [p.id, p.status]))
    const phases = await prisma.paymentPhase.findMany({
      where: { projectId },
      select: { id: true, name: true, dueDate: true, isActive: true, taskId: true },
      orderBy: { sortOrder: 'asc' },
    })
    const stages: StageForTask[] = phases.map((p) => ({ ...p, status: statusById.get(p.id) ?? 'UNPAID' }))
    const linkedIds = stages.map((x) => x.taskId).filter((x): x is string => !!x)
    const tasks = linkedIds.length
      ? await prisma.task.findMany({ where: { id: { in: linkedIds } }, select: { id: true, title: true, status: true, dueDate: true, isActive: true } })
      : []
    const ops = planPaymentTaskSync(stages, new Map(tasks.map((t) => [t.id, t])))
    if (!ops.length) return

    let categoryId: string | null = null
    let assigneeId: string | null = null
    if (ops.some((o) => o.kind === 'create')) {
      categoryId = (await findOrCreateCategory(CATEGORY_NAME)).category.id
      // The admin who set up the payments owns the follow-ups. An admin who is
      // not on the project team is added to it, so the task can be theirs.
      if (!(await canBeAssigned(actorUserId, projectId))) {
        const actor = await prisma.user.findFirst({ where: { id: actorUserId, isActive: true }, select: { id: true, customRole: { select: { isExternal: true } } } })
        if (actor && !actor.customRole?.isExternal) {
          await prisma.projectMember.upsert({
            where: { userId_projectId: { userId: actorUserId, projectId } },
            update: {},
            create: { organizationId: getOrgId(), userId: actorUserId, projectId },
          })
        }
      }
      assigneeId = (await canBeAssigned(actorUserId, projectId)) ? actorUserId : null
    }

    for (const op of ops) {
      if (op.kind === 'create') {
        const created = await prisma.task.create({
          data: {
            projectId, title: op.title, description: DESCRIPTION, status: op.status, priority: 'HIGH', points: PAYMENT_POINTS,
            assigneeId, categoryId, dueDate: op.dueDate, completedAt: op.status === 'DONE' ? new Date() : null,
          },
          select: { id: true },
        })
        await prisma.paymentPhase.update({ where: { id: op.phaseId }, data: { taskId: created.id } })
      } else {
        const completedAt = op.data.status === 'DONE' ? new Date() : op.data.status ? null : undefined
        await prisma.task.update({
          where: { id: op.taskId },
          data: { ...op.data, ...(completedAt !== undefined && { completedAt }) },
        })
      }
    }
  } catch (error) {
    console.error('[payment-tasks] sync failed (payment change kept)', error)
  }
}

/** The payments summary after a change, with the stage tasks brought in line first. */
export async function summaryAfterChange(projectId: string, actorUserId: string): Promise<PaymentsSummary> {
  const summary = await loadPaymentsSummary(projectId)
  await syncPaymentTasks(projectId, actorUserId, summary)
  return summary
}
