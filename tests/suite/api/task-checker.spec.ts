/**
 * Two people per task: the checker (Trijya issue "Option to add more than one
 * member for task", 10 Dec 2026). A second name on the task, following the same
 * membership rule as the assignee and never the same person. The task shows in
 * both people's lists, both are notified, and either may change its status.
 */
import { expect, test } from '@playwright/test'

import { as, call } from '../support/api'
import { closeDb, db } from '../support/db'
import { fx, tag } from '../support/fixtures'

test.afterAll(closeDb)
test.describe.configure({ mode: 'serial' })
const ORG = 'trijya' as const

let projectId = ''
let taskId = ''

test.describe('task checker', () => {
  test('setup: a project with a doer (emp), a checker (spare) and a bystander (outsider)', async () => {
    const f = fx(ORG)
    const r = await call(await as(ORG, 'admin'), 'POST', '/api/projects', {
      name: tag('checker'), status: 'ACTIVE', priority: 'MEDIUM', leadId: f.users.lead.id,
      memberIds: [f.users.emp.id, f.users.spare.id, f.users.outsider.id],
    })
    expect(r.status, r.error ?? '').toBe(201)
    projectId = r.data.id
  })

  test('a task can be created with a checker; both people are told, each in their own words', async () => {
    const f = fx(ORG)
    const before = (await call(await as(ORG, 'spare'), 'GET', '/api/dashboard/employee')).data.myOpenTasksCount as number
    const title = tag('drawings check')
    const r = await call(await as(ORG, 'admin'), 'POST', '/api/tasks', {
      projectId, title, assigneeId: f.users.emp.id, checkerId: f.users.spare.id,
    })
    expect(r.status, r.error ?? '').toBe(201)
    taskId = r.data.id
    expect(r.data.assigneeId).toBe(f.users.emp.id)
    expect(r.data.checkerId).toBe(f.users.spare.id)
    expect(r.data.checkerName).toBe(f.users.spare.name)

    const notes = await db().notification.findMany({
      where: { userId: { in: [f.users.emp.id, f.users.spare.id] }, body: { contains: title } },
      select: { userId: true, title: true, body: true },
    })
    expect(notes.find((n) => n.userId === f.users.emp.id)?.body).toContain('assigned you')
    expect(notes.find((n) => n.userId === f.users.spare.id)?.title).toBe('A task for you to check')
    expect(notes.find((n) => n.userId === f.users.spare.id)?.body).toContain('asked you to check')

    // It is on the checker's own dashboard too.
    const after = (await call(await as(ORG, 'spare'), 'GET', '/api/dashboard/employee')).data.myOpenTasksCount as number
    expect(after).toBe(before + 1)
  })

  test('the checker, like the doer, can change the status; a bystander on the project cannot', async () => {
    expect((await call(await as(ORG, 'spare'), 'PATCH', `/api/tasks/${taskId}`, { status: 'DONE' })).status).toBe(200)
    expect((await call(await as(ORG, 'emp'), 'PATCH', `/api/tasks/${taskId}`, { status: 'IN_PROGRESS' })).status).toBe(200)
    expect((await call(await as(ORG, 'outsider'), 'PATCH', `/api/tasks/${taskId}`, { status: 'DONE' })).status).toBe(403)
    // ...and the checker cannot edit anything else about it.
    expect((await call(await as(ORG, 'spare'), 'PATCH', `/api/tasks/${taskId}`, { title: 'renamed by checker' })).status).toBe(403)
  })

  test('the doer and the checker are always two different people', async () => {
    const f = fx(ORG)
    const admin = await as(ORG, 'admin')
    const same = await call(admin, 'POST', '/api/tasks', { projectId, title: tag('same'), assigneeId: f.users.emp.id, checkerId: f.users.emp.id })
    expect(same.status).toBe(400)
    // Either side of an edit is checked against the other's stored value.
    expect((await call(admin, 'PATCH', `/api/tasks/${taskId}`, { checkerId: f.users.emp.id })).status).toBe(400)
    expect((await call(admin, 'PATCH', `/api/tasks/${taskId}`, { assigneeId: f.users.spare.id })).status).toBe(400)
    // Swapping both in one edit is fine.
    const swap = await call(admin, 'PATCH', `/api/tasks/${taskId}`, { assigneeId: f.users.spare.id, checkerId: f.users.emp.id })
    expect(swap.status, swap.error ?? '').toBe(200)
    expect([swap.data.assigneeId, swap.data.checkerId]).toEqual([f.users.spare.id, f.users.emp.id])
    // Bulk-assigning a task to its own checker is refused.
    const bulk = await call(admin, 'PATCH', '/api/tasks/bulk', { taskIds: [taskId], set: { assigneeId: f.users.emp.id } })
    expect(bulk.status).toBe(400)
    expect(bulk.error).toContain('checker')
  })

  test('the checker must be on the project, and in the same company', async () => {
    const admin = await as(ORG, 'admin')
    const notMember = fx(ORG).users.pending.id
    expect((await call(admin, 'PATCH', `/api/tasks/${taskId}`, { checkerId: notMember })).status).toBe(400)
    expect((await call(admin, 'PATCH', `/api/tasks/${taskId}`, { checkerId: fx('rig360').users.emp.id })).status).toBe(400)
    expect((await call(admin, 'POST', '/api/tasks', { projectId, title: tag('x'), checkerId: fx('rig360').users.admin.id })).status).toBe(400)
    expect((await call(admin, 'PATCH', `/api/tasks/${taskId}`, { checkerId: 42 })).status).toBe(400)
  })

  test('the checker can be cleared, and is taken off when they leave the project', async () => {
    const f = fx(ORG)
    const admin = await as(ORG, 'admin')
    const cleared = await call(admin, 'PATCH', `/api/tasks/${taskId}`, { checkerId: null })
    expect(cleared.status).toBe(200)
    expect(cleared.data.checkerId).toBeNull()

    expect((await call(admin, 'PATCH', `/api/tasks/${taskId}`, { checkerId: f.users.outsider.id })).status).toBe(200)
    expect((await call(admin, 'DELETE', `/api/projects/${projectId}/members/${f.users.outsider.id}`)).status).toBe(200)
    const row = await db().task.findUnique({ where: { id: taskId }, select: { checkerId: true, assigneeId: true } })
    expect(row?.checkerId).toBeNull()
    expect(row?.assigneeId).toBe(f.users.spare.id)
  })

  test('tasks without a checker read as before', async () => {
    const r = await call(await as(ORG, 'admin'), 'POST', '/api/tasks', { projectId, title: tag('plain'), assigneeId: fx(ORG).users.emp.id })
    expect(r.status).toBe(201)
    expect(r.data.checkerId).toBeNull()
    expect(r.data.checkerName).toBeNull()
  })
})
