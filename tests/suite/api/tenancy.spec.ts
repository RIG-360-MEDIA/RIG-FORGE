/**
 * Multi-tenancy: Trijya (trijya) and RIG 360 (rig360) never see or change each
 * other's data, by listing OR by id, and every row a company creates is stamped
 * with that company.
 *
 * Needs a production build (FORGE_SERVER_MODE=start). Under `next dev` the
 * per-request company context does not survive into route handlers, so every
 * request runs as rig360 and these checks would prove nothing.
 */
import { expect, test } from '@playwright/test'

import { as, call, ids } from '../support/api'
import { closeDb, db } from '../support/db'
import { SERVER_MODE } from '../support/env'
import { fx, tag, type Org } from '../support/fixtures'

test.skip(SERVER_MODE !== 'start', 'company scoping only works in a production build; run the server with --mode start')
test.afterAll(closeDb)

const PAIRS: Array<[Org, Org]> = [['trijya', 'rig360'], ['rig360', 'trijya']]

for (const [me, other] of PAIRS) {
  test.describe(`${me} cannot reach ${other}`, () => {
    test('project lists and lookups by id', async () => {
      const s = await as(me, 'super')
      const theirs = fx(other)
      const list = await call(s, 'GET', '/api/projects?limit=100')
      expect(list.status).toBe(200)
      const mine = ids(list.data.items)
      expect(mine.has(fx(me).project.id)).toBe(true)
      expect(mine.has(theirs.project.id)).toBe(false)
      expect(mine.has(theirs.privateProject.id)).toBe(false)
      for (const [m, path, body] of [
        ['GET', `/api/projects/${theirs.project.id}`],
        ['PATCH', `/api/projects/${theirs.project.id}`, { description: 'cross-company write' }],
        ['DELETE', `/api/projects/${theirs.project.id}`],
        ['GET', `/api/projects/${theirs.project.id}/members`],
        ['POST', `/api/projects/${theirs.project.id}/members`, { userIds: [fx(me).users.emp.id] }],
        ['GET', `/api/threads/project/${theirs.project.id}`],
        ['POST', `/api/threads/project/${theirs.project.id}`, { content: 'cross-company post' }],
        ['GET', `/api/projects/${theirs.project.id}/payments`],
      ] as const) {
        const r = await call(s, m, path, body)
        expect([403, 404], `${m} ${path} -> ${r.status}`).toContain(r.status)
      }
      const still = await db().project.findUnique({ where: { id: theirs.project.id } })
      expect(still?.isActive).toBe(true)
      expect(still?.description).not.toBe('cross-company write')
    })

    test('tasks', async () => {
      const s = await as(me, 'super')
      const theirs = fx(other)
      const all = await call(s, 'GET', '/api/tasks?limit=50')
      expect(all.status).toBe(200)
      const orgs = await db().task.findMany({ where: { id: { in: all.data.items.map((t: { id: string }) => t.id) } }, select: { organizationId: true } })
      expect(orgs.every((t) => t.organizationId === me)).toBe(true)
      const byProject = await call(s, 'GET', `/api/tasks?projectId=${theirs.project.id}`)
      expect(byProject.status === 200 ? byProject.data.items.length : 0).toBe(0)
      for (const [m, path, body] of [
        ['PATCH', `/api/tasks/${theirs.project.taskId}`, { title: 'cross-company write' }],
        ['DELETE', `/api/tasks/${theirs.project.taskId}`],
        ['POST', '/api/tasks', { projectId: theirs.project.id, title: 'cross-company task' }],
        ['POST', '/api/tasks/bulk', { projectId: theirs.project.id, titles: ['cross-company task'] }],
        ['GET', `/api/threads/task/${theirs.project.taskId}`],
      ] as const) {
        const r = await call(s, m, path, body)
        expect([400, 403, 404], `${m} ${path} -> ${r.status}`).toContain(r.status)
      }
      const t = await db().task.findUnique({ where: { id: theirs.project.taskId } })
      expect(t?.title).toBe('Suite fixture task')
      expect(t?.isActive).toBe(true)
    })

    test('people and accounts', async () => {
      const s = await as(me, 'super')
      const theirs = fx(other)
      const users = await call(s, 'GET', '/api/users?limit=100')
      expect(users.status).toBe(200)
      const seen = ids(users.data.items)
      expect(seen.has(fx(me).users.emp.id)).toBe(true)
      for (const u of Object.values(theirs.users)) expect(seen.has(u.id), `sees ${u.email}`).toBe(false)
      const search = await call(s, 'GET', `/api/users?search=${encodeURIComponent(other)}&limit=100`)
      for (const u of Object.values(theirs.users)) expect(ids(search.data?.items).has(u.id)).toBe(false)
      for (const [m, path, body] of [
        ['GET', `/api/users/${theirs.users.emp.id}/detail`],
        ['PATCH', `/api/users/${theirs.users.emp.id}`, { role: 'ADMIN' }],
        ['DELETE', `/api/users/${theirs.users.emp.id}`],
        ['POST', `/api/admin/users/${theirs.users.emp.id}/reset-password`],
        ['POST', `/api/admin/onboarding/approve/${theirs.users.pending.id}`, {}],
        ['DELETE', `/api/admin/onboarding/reject/${theirs.users.pending.id}`],
        ['POST', '/api/notifications/admin-send', { targetUserId: theirs.users.emp.id, title: 'x', body: 'y', type: 'ADMIN_MESSAGE' }],
        ['POST', '/api/notifications/admin-send', { targetUserId: theirs.users.emp.email, title: 'x', body: 'y', type: 'ADMIN_MESSAGE' }],
      ] as const) {
        const r = await call(s, m, path, body)
        expect([400, 403, 404], `${m} ${path} -> ${r.status} ${r.error ?? ''}`).toContain(r.status)
      }
      const u = await db().user.findUnique({ where: { id: theirs.users.emp.id } })
      expect(u?.role).toBe('EMPLOYEE')
      expect(u?.isActive).toBe(true)
      const pend = await db().user.findUnique({ where: { id: theirs.users.pending.id } })
      expect(pend?.isOnboarding).toBe(true)
      const roles = await call(s, 'GET', '/api/admin/roles')
      expect(roles.data.map((r: { id: string }) => r.id)).not.toContain(theirs.clientRoleId)
      expect((await call(s, 'PATCH', `/api/users/${fx(me).users.spare.id}`, { customRoleId: theirs.clientRoleId })).status).toBeGreaterThanOrEqual(400)
    })

    test('tickets', async () => {
      const s = await as(me, 'super')
      const theirs = fx(other)
      const list = await call(s, 'GET', '/api/tickets')
      expect(list.status).toBe(200)
      expect(ids(list.data).has(theirs.project.ticketId)).toBe(false)
      for (const [m, path, body] of [
        ['GET', `/api/tickets/${theirs.project.ticketId}`],
        ['PATCH', `/api/tickets/${theirs.project.ticketId}`, { title: 'cross-company edit' }],
        ['POST', `/api/tickets/${theirs.project.ticketId}/accept`],
        ['POST', `/api/tickets/${theirs.project.ticketId}/comments`, { body: 'cross-company comment' }],
        ['POST', '/api/tickets', { projectId: theirs.project.id, title: 'cross-company', description: 'raised on another company project' }],
      ] as const) {
        const r = await call(s, m, path, body)
        expect([400, 403, 404], `${m} ${path} -> ${r.status}`).toContain(r.status)
      }
    })

    test('chat: cannot message or add people from the other company', async () => {
      const s = await as(me, 'admin')
      const theirs = fx(other)
      const users = await call(s, 'GET', '/api/chat/users')
      expect(users.status).toBe(200)
      const list = (users.data.users ?? users.data) as Array<{ id: string }>
      for (const u of Object.values(theirs.users)) expect(ids(list).has(u.id)).toBe(false)
      const dm = await call(s, 'POST', '/api/chat/conversations', { type: 'DIRECT', userId: theirs.users.emp.id })
      expect([400, 403, 404], `DM to other company -> ${dm.status}`).toContain(dm.status)
      const group = await call(s, 'POST', '/api/chat/conversations', { type: 'GROUP', title: tag('xorg group'), memberIds: [fx(me).users.emp.id, theirs.users.emp.id] })
      if (group.status === 200) {
        const members = await db().conversationMember.findMany({ where: { conversationId: group.data.conversation.id } })
        expect(members.map((m) => m.userId), 'group must not include another company').not.toContain(theirs.users.emp.id)
      } else {
        expect([400, 403, 404]).toContain(group.status)
      }
    })

    test('templates, categories, clients, issues, reports, proposals', async () => {
      const s = await as(me, 'super')
      const o = await as(other, 'super')
      // Categories and templates: Trijya makes them through the API; RIG 360 does not have the
      // feature, so its rows are written straight to the sandbox to prove scoping both ways.
      let catId: string, tplId: string
      if (other === 'trijya') {
        const cat = await call(o, 'POST', '/api/task-categories', { name: tag('xorg cat') })
        expect([200, 201]).toContain(cat.status)
        const tpl = await call(o, 'POST', '/api/task-templates', { name: tag('xorg tpl'), items: [{ title: 'one' }] })
        expect(tpl.status).toBe(201)
        catId = cat.data.id; tplId = tpl.data.id
      } else {
        catId = (await db().taskCategory.create({ data: { organizationId: other, name: tag('xorg cat') } })).id
        tplId = (await db().taskTemplate.create({ data: { organizationId: other, name: tag('xorg tpl'), items: { create: [{ organizationId: other, title: 'one' }] } } })).id
      }
      expect(ids((await call(s, 'GET', '/api/task-categories?all=1')).data).has(catId)).toBe(false)
      const myTemplates = await call(s, 'GET', '/api/task-templates?all=1')
      expect(myTemplates.status === 200 ? ids(myTemplates.data).has(tplId) : false).toBe(false)
      expect([403, 404]).toContain((await call(s, 'GET', `/api/task-templates/${tplId}`)).status)
      expect([403, 404]).toContain((await call(s, 'PUT', `/api/task-templates/${tplId}`, { name: 'hijack', items: [{ title: 'x' }] })).status)
      expect([403, 404]).toContain((await call(s, 'PATCH', `/api/task-categories/${catId}`, { name: tag('hijack') })).status)
      const apply = await call(s, 'POST', `/api/projects/${fx(me).project.id}/apply-template`, { templateId: tplId })
      expect([400, 403, 404]).toContain(apply.status)

      const issues = await call(s, 'GET', '/api/issues')
      const issueOrgs = await db().issue.findMany({ where: { id: { in: (issues.data.items ?? []).map((i: { id: string }) => i.id) } }, select: { organizationId: true } })
      expect(issueOrgs.every((i) => i.organizationId === me)).toBe(true)
      const theirIssue = await db().issue.findFirst({ where: { organizationId: other } })
      if (theirIssue) expect([403, 404]).toContain((await call(s, 'PATCH', `/api/issues/${theirIssue.id}`, { status: 'CLOSED' })).status)
      const media = await call(s, 'GET', `/api/issues/media/issues/${other}/anything.png`)
      expect([403, 404], `issue screenshot of another company -> ${media.status}`).toContain(media.status)

      const clients = await call(s, 'GET', '/api/clients?limit=100')
      const clientOrgs = await db().client.findMany({ where: { id: { in: (clients.data.items ?? []).map((c: { id: string }) => c.id) } }, select: { organizationId: true } })
      expect(clientOrgs.every((c) => c.organizationId === me)).toBe(true)

      const reports = await call(s, 'GET', '/api/reports')
      const rOrgs = await db().weeklyReport.findMany({ where: { id: { in: (reports.data ?? []).map((r: { id: string }) => r.id) } }, select: { organizationId: true } })
      expect(rOrgs.every((r) => r.organizationId === me)).toBe(true)

      // Proposals are Trijya's; RIG 360 cannot make any, so only one direction applies.
      if (other !== 'trijya') {
        expect((await call(o, 'GET', '/api/proposals')).status).toBe(403)
        return
      }
      const made = await call(o, 'POST', '/api/proposals', {
        client: { salutation: 'Sir', name: 'Tenancy Client', city: 'Delhi' }, projectType: 'Villa', location: 'Dehradun', disciplines: ['Architecture'],
      }, { timeoutMs: 420_000 })
      expect(made.status, `proposal create ${made.error ?? ''}`).toBe(201)
      const theirProposal = { id: made.data.id as string }
      expect((await db().proposal.findUnique({ where: { id: theirProposal.id } }))?.organizationId).toBe(other)
      {
        for (const [m, path] of [
          ['GET', `/api/proposals/${theirProposal.id}`], ['GET', `/api/proposals/${theirProposal.id}/pdf`],
          ['PATCH', `/api/proposals/${theirProposal.id}`], ['DELETE', `/api/proposals/${theirProposal.id}`],
          ['POST', `/api/proposals/${theirProposal.id}/accept`],
        ] as const) {
          const r = await call(s, m, path, m === 'GET' || m === 'DELETE' ? undefined : { status: 'SENT', area: '100' })
          expect([403, 404, 409], `${m} ${path} -> ${r.status}`).toContain(r.status)
          expect(r.status === 409 ? 'conflict leaks existence' : 'ok').toBe('ok')
        }
        expect(ids((await call(s, 'GET', '/api/proposals')).data).has(theirProposal.id)).toBe(false)
      }
    })
  })
}

test.describe('rows are stamped with the company that made them', () => {
  test('a Trijya admin creating through the API writes only trijya rows', async () => {
    test.setTimeout(300_000)
    const s = await as('trijya', 'super')
    const f = fx('trijya')
    const p = db()
    const proj = await call(s, 'POST', '/api/projects', { name: tag('stamp'), leadId: f.users.lead.id, memberIds: [f.users.emp.id], status: 'ACTIVE', priority: 'LOW' })
    expect(proj.status).toBe(201)
    const pid = proj.data.id as string
    const cat = await call(s, 'POST', '/api/task-categories', { name: tag('stamp cat') })
    const task = await call(s, 'POST', '/api/tasks', { projectId: pid, title: 'stamp task', assigneeId: f.users.emp.id, categoryId: cat.data.id })
    expect(task.status).toBe(201)
    const ticket = await call(await as('trijya', 'emp'), 'POST', '/api/tickets', { projectId: pid, title: 'Stamp ticket', description: 'Checking which company this row lands in.' })
    expect(ticket.status).toBe(201)
    const comment = await call(s, 'POST', `/api/tickets/${ticket.data.id}/comments`, { body: 'stamp comment' })
    expect(comment.status).toBe(201)
    const tpl = await call(s, 'POST', '/api/task-templates', { name: tag('stamp tpl'), items: [{ title: 'a', categoryName: tag('stamp newcat') }, { title: 'b' }] })
    expect(tpl.status).toBe(201)
    const applied = await call(s, 'POST', `/api/projects/${pid}/apply-template`, { templateId: tpl.data.id })
    expect(applied.status).toBe(201)
    const thread = await call(s, 'POST', `/api/threads/project/${pid}`, { content: 'stamp message' })
    expect(thread.status).toBe(201)
    const tthread = await call(s, 'POST', `/api/threads/task/${task.data.id}`, { content: 'stamp task message' })
    expect(tthread.status).toBe(201)
    const pay = await call(s, 'POST', `/api/projects/${pid}/payments`, { basis: 'FIXED', fee: '1,00,000', gstPercent: '18', stages: [{ name: 'Advance', percent: '100' }] })
    expect([200, 201], `payments setup ${pay.status} ${pay.error}`).toContain(pay.status)
    const dm = await call(s, 'POST', '/api/chat/conversations', { type: 'GROUP', title: tag('stamp group'), memberIds: [f.users.emp.id] })
    expect(dm.status).toBe(200)
    const msg = await call(s, 'POST', `/api/chat/conversations/${dm.data.conversation.id}/messages`, { content: 'stamp chat' })
    expect(msg.status).toBe(200)

    const where = { organizationId: { not: 'trijya' } }
    const leaks = {
      members: await p.projectMember.count({ where: { projectId: pid, ...where } }),
      thread: await p.projectThread.count({ where: { projectId: pid, ...where } }),
      tasks: await p.task.count({ where: { projectId: pid, ...where } }),
      tickets: await p.ticket.count({ where: { projectId: pid, ...where } }),
      comments: await p.ticketComment.count({ where: { ticketId: ticket.data.id, ...where } }),
      templateItems: await p.taskTemplateItem.count({ where: { templateId: tpl.data.id, ...where } }),
      categories: await p.taskCategory.count({ where: { name: { startsWith: 'ZT stamp' }, ...where } }),
      threadMessages: await p.threadMessage.count({ where: { content: { startsWith: 'stamp' }, ...where } }),
      taskThreads: await p.taskThread.count({ where: { taskId: task.data.id, ...where } }),
      notifications: await p.notification.count({ where: { userId: { in: Object.values(f.users).map((u) => u.id) }, ...where } }),
      paymentPlan: await p.paymentPlan.count({ where: { projectId: pid, ...where } }),
      paymentPhases: await p.paymentPhase.count({ where: { projectId: pid, ...where } }),
      paymentAudit: await p.paymentAuditLog.count({ where: { projectId: pid, ...where } }),
      chatMembers: await p.conversationMember.count({ where: { conversationId: dm.data.conversation.id, ...where } }),
      chatMessages: await p.chatMessage.count({ where: { conversationId: dm.data.conversation.id, ...where } }),
    }
    expect(leaks).toEqual(Object.fromEntries(Object.keys(leaks).map((k) => [k, 0])))
  })
})
