// Real-data check of project approvals on the sandbox (a real project and users; every row made is deleted). Usage: node --env-file=.env.local --import tsx scripts/approvals-real-check.ts
import { prisma } from '@/lib/db'
import { runWithOrg } from '@/lib/tenant-context'
import { createApproval, listApprovals, updateApproval } from '@/lib/approvals/store'
import { sendApprovalReminders } from '@/lib/approvals/reminders'
import { validateApproval } from '@/lib/approvals/rules'

runWithOrg('trijya', async () => {
  const project = await prisma.project.findFirst({ where: { isActive: true }, select: { id: true, name: true, leadId: true } })
  const user = await prisma.user.findFirst({ where: { isActive: true }, select: { id: true } })
  if (!project || !user) throw new Error('no project/user in trijya sandbox')
  console.log('project found; lead set:', !!project.leadId)
  const v = (b: Record<string, unknown>) => { const r = validateApproval(b); if ('error' in r) throw new Error(r.error); return r.value }
  const made: string[] = []
  const startNotes = await prisma.notification.count()
  try {
    const fire = await createApproval(project.id, user.id, v({ kind: 'fire_noc', status: 'submitted', appliedOn: '2026-10-01', authority: 'UK Fire Services', nextActionOn: '2026-12-01' }), 'Submitted online')
    made.push(fire.id)
    const sanction = await createApproval(project.id, user.id, v({ kind: 'building_sanction', status: 'approved', appliedOn: '2025-11-01', decidedOn: '2026-01-15', validUntil: '2027-01-05', referenceNo: 'TEST/123' }), null)
    made.push(sanction.id)
    await updateApproval(project.id, fire.id, user.id, v({ kind: 'fire_noc', status: 'query_raised', appliedOn: '2026-10-01', authority: 'UK Fire Services', nextActionOn: '2026-12-05' }), 'Query: show fire tender path on site plan')
    const l = await listApprovals(project.id)
    const mine = l.items.filter((i) => made.includes(i.id))
    console.log('listed:', mine.map((i) => `${i.kind}:${i.status}`).join(', '), '| events:', l.events.filter((e) => made.includes(e.approvalId)).length)
    const ev = l.events.find((e) => e.approvalId === fire.id && e.note?.startsWith('Query'))
    console.log('query event change:', JSON.stringify(ev?.change), '| by named user:', !!ev?.userName)
    const today = new Date('2026-12-09T00:00:00.000Z')
    const r1 = await sendApprovalReminders(today)
    const r2 = await sendApprovalReminders(today)
    console.log('reminders run 1:', JSON.stringify(r1), '| run 2 (must send 0 new for ours):', JSON.stringify(r2))
    const keys = (await prisma.projectApproval.findMany({ where: { id: { in: made } }, select: { kind: true, lastReminder: true } })).map((x) => `${x.kind}=${x.lastReminder}`)
    console.log('reminder keys:', keys.join(', '))
  } finally {
    await prisma.notification.deleteMany({ where: { linkTo: `/dashboard/projects/${project.id}#approvals`, createdAt: { gte: new Date(Date.now() - 10 * 60_000) } } })
    await prisma.projectApprovalEvent.deleteMany({ where: { approvalId: { in: made } } })
    await prisma.projectApproval.deleteMany({ where: { id: { in: made } } })
    console.log('cleaned; notifications back to start:', (await prisma.notification.count()) === startNotes, '| approvals left:', await prisma.projectApproval.count())
  }
}).catch((e) => { console.error('FAILED', e.message); process.exit(1) }).finally(() => prisma.$disconnect())
