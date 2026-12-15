/**
 * Daily approval reminders for the current company (called once per company
 * by app/api/cron/approvals-reminders inside its tenant context).
 */
import { prisma } from '@/lib/db'

import { KIND_LABEL, reminderDue, type ApprovalStatus } from './rules'

export async function sendApprovalReminders(today: Date): Promise<{ approvals: number; reminders: number }> {
  const rows = await prisma.projectApproval.findMany({
    where: { status: { notIn: ['rejected', 'withdrawn'] }, OR: [{ validUntil: { not: null } }, { nextActionOn: { not: null } }] },
  })
  const admins = await prisma.user.findMany({ where: { isActive: true, role: { in: ['ADMIN', 'SUPER_ADMIN'] } }, select: { id: true } })
  let sent = 0
  for (const a of rows) {
    const due = reminderDue({ ...a, status: a.status as ApprovalStatus }, today, a.lastReminder)
    if (!due) continue
    const project = await prisma.project.findFirst({ where: { id: a.projectId, isActive: true }, select: { id: true, name: true, leadId: true } })
    if (!project) continue
    const to = new Set(admins.map((u) => u.id))
    if (project.leadId) to.add(project.leadId)
    const what = a.kind === 'other' ? a.title ?? 'Approval' : KIND_LABEL[a.kind] ?? a.kind
    await prisma.$transaction([
      prisma.notification.createMany({
        data: [...to].map((userId) => ({
          userId, type: 'PROJECT_UPDATE' as const,
          title: `${what}: ${project.name}`,
          body: `${what} for ${project.name} ${due.text}.`,
          linkTo: `/dashboard/projects/${project.id}#approvals`,
        })),
      }),
      prisma.projectApproval.update({ where: { id: a.id }, data: { lastReminder: due.key } }),
    ])
    sent++
  }
  return { approvals: rows.length, reminders: sent }
}
