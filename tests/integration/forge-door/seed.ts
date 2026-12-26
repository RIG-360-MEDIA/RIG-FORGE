/** Writes the made-up data into a local test database and takes it out again. */
import { PrismaClient } from '@prisma/client'

import { FEES, NOW, ORG, OTHER, PEOPLE, PROJECTS, TASKS, TICKETS } from './data'

/** Payment records are append-only by a trigger, also here: on this local test database only, the clean-up steps past it. */
export async function clear(db: PrismaClient): Promise<void> {
  const where = { organizationId: { in: [ORG, OTHER] } }
  await db.$transaction(async (t) => {
    await t.$executeRawUnsafe('SET LOCAL session_replication_role = replica')
    await t.paymentAllocation.deleteMany({ where })
    await t.paymentReceipt.deleteMany({ where })
    await t.paymentFeeChange.deleteMany({ where })
    await t.paymentPhase.deleteMany({ where })
    await t.paymentPlan.deleteMany({ where })
    await t.ticket.deleteMany({ where })
    await t.task.deleteMany({ where })
    await t.projectMember.deleteMany({ where })
    await t.project.deleteMany({ where })
    await t.user.deleteMany({ where })
    await t.customRole.deleteMany({ where })
  })
}

export async function seed(db: PrismaClient): Promise<void> {
  await clear(db)
  await db.customRole.create({ data: { id: 'ft-role-client', organizationId: ORG, name: 'Client', isExternal: true, permissions: [] } })
  await db.user.createMany({
    data: PEOPLE.map((p) => ({
      id: p.id, organizationId: p.org ?? ORG, name: p.name, email: `${p.id}@example.test`, passwordHash: 'x', role: p.role,
      currentStatus: p.working ? 'WORKING' as const : 'NOT_WORKING' as const, ...(p.external ? { customRoleId: 'ft-role-client' } : {}),
    })),
  })
  await db.project.createMany({
    data: PROJECTS.map((p) => ({ id: p.id, organizationId: p.org ?? ORG, name: p.name, status: p.status, priority: p.priority, leadId: p.lead, siteLocation: p.site || null })),
  })
  await db.projectMember.createMany({ data: PROJECTS.flatMap((p) => p.members.map((userId) => ({ userId, projectId: p.id, organizationId: p.org ?? ORG }))) })
  await db.task.createMany({
    data: TASKS.map((t) => ({
      id: t.id, organizationId: t.org ?? ORG, title: t.title, projectId: t.project, assigneeId: t.assignee, checkerId: t.checker,
      status: t.status, priority: t.priority, dueDate: t.due, completedAt: t.done,
    })),
  })
  await db.ticket.createMany({
    data: TICKETS.map((t) => ({ id: t.id, organizationId: t.org ?? ORG, title: t.title, description: 'Made-up ticket for a test.', projectId: t.project, raisedById: t.by, helperId: t.helper, status: t.status })),
  })
  for (const f of FEES) {
    const plan = await db.paymentPlan.create({ data: { organizationId: ORG, projectId: f.project, basis: 'FIXED', createdById: 'ft-admin' } })
    await db.paymentFeeChange.create({ data: { organizationId: ORG, planId: plan.id, kind: 'INITIAL', amountDelta: BigInt(f.fee), reason: 'agreed', createdById: 'ft-admin' } })
    const due = new Date(NOW.getTime() + (f.pastDue ? -400 : 4000) * 24 * 60 * 60_000)
    const phase = await db.paymentPhase.create({ data: { organizationId: ORG, projectId: f.project, name: 'Stage 1', amount: BigInt(f.fee), dueDate: due } })
    if (f.received > 0) {
      const receipt = await db.paymentReceipt.create({ data: { organizationId: ORG, projectId: f.project, receivedOn: NOW, amount: BigInt(f.received), mode: 'BANK', createdById: 'ft-admin' } })
      await db.paymentAllocation.create({ data: { organizationId: ORG, receiptId: receipt.id, phaseId: phase.id, amount: BigInt(f.received), createdById: 'ft-admin' } })
    }
  }
}
