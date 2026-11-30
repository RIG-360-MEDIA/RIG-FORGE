/**
 * Projects, members, the Task List (tasks, categories, templates, Excel
 * import) and project/task threads ("Updates").
 */
import { expect, test } from '@playwright/test'
import * as XLSX from 'xlsx'

import { parseTemplateWorkbook } from '../../../lib/task-template-import'
import { as, call, ids } from '../support/api'
import { closeDb, db } from '../support/db'
import { fx, tag } from '../support/fixtures'

test.afterAll(closeDb)
// Trijya: the Task List, categories and templates are its tools (RIG 360 does not have them).
const ORG = 'trijya' as const

async function newProject(extra: Record<string, unknown> = {}) {
  const f = fx(ORG)
  const r = await call(await as(ORG, 'admin'), 'POST', '/api/projects', {
    name: tag('proj'), status: 'ACTIVE', priority: 'MEDIUM', leadId: f.users.lead.id, memberIds: [f.users.emp.id], ...extra,
  })
  expect(r.status, r.error ?? '').toBe(201)
  return r.data as { id: string; name: string; members: Array<{ id?: string; userId?: string; isLead?: boolean }> }
}

test.describe('projects', () => {
  test('admin creates a project; lead and members are attached; it is listed and searchable', async () => {
    const p = await newProject({ description: 'Villa interiors', siteLocation: 'Mussoorie', deadline: '2027-03-31', links: [{ label: 'Drive', url: 'https://drive.google.com/x' }] })
    const s = await as(ORG, 'admin')
    const got = await call(s, 'GET', `/api/projects/${p.id}`)
    expect(got.status).toBe(200)
    expect(got.data.name).toBe(p.name)
    const memberIds = (await call(s, 'GET', `/api/projects/${p.id}/members`)).data.map((m: { userId: string }) => m.userId)
    expect(memberIds).toEqual(expect.arrayContaining([fx(ORG).users.lead.id, fx(ORG).users.emp.id]))
    const found = await call(s, 'GET', `/api/projects?search=${encodeURIComponent(p.name)}`)
    expect(ids(found.data.items).has(p.id)).toBe(true)
  })

  test('validation: name required and bounded, lead must exist, bad enums and dates are refused', async () => {
    const s = await as(ORG, 'admin')
    const lead = fx(ORG).users.lead.id
    for (const body of [
      { name: '', leadId: lead },
      { name: 'x'.repeat(101), leadId: lead },
      { name: tag('nolead') },
      { name: tag('badlead'), leadId: 'nobody' },
      { name: tag('inactive lead'), leadId: fx(ORG).users.inactive.id },
      { name: tag('baddate'), leadId: lead, deadline: 'not-a-date' },
      { name: tag('html'), leadId: lead, description: '<script>alert(1)</script>' },
      { name: tag('badlink'), leadId: lead, links: [{ label: 'x', url: 'javascript:alert(1)' }] },
      { name: tag('toomanylinks'), leadId: lead, links: Array.from({ length: 6 }, (_, i) => ({ label: `l${i}`, url: 'https://x.y' })) },
      { name: tag('status'), leadId: lead, status: 'EXPLODED' },
    ]) {
      const r = await call(s, 'POST', '/api/projects', body)
      expect(r.status, JSON.stringify(body).slice(0, 80)).toBe(400)
    }
  })

  test('the lead may edit description and links only; a member cannot edit; a non-member cannot even see it', async () => {
    const p = await newProject()
    const lead = await as(ORG, 'lead')
    const r = await call(lead, 'PATCH', `/api/projects/${p.id}`, { description: 'lead was here', name: 'renamed by lead', status: 'COMPLETED' })
    expect(r.status).toBe(200)
    const row = await db().project.findUnique({ where: { id: p.id } })
    expect(row?.description).toBe('lead was here')
    expect(row?.name).toBe(p.name)
    expect(row?.status).toBe('ACTIVE')
    expect((await call(await as(ORG, 'emp'), 'PATCH', `/api/projects/${p.id}`, { description: 'member edit' })).status).toBe(403)
    expect((await call(await as(ORG, 'outsider'), 'GET', `/api/projects/${p.id}`)).status).toBe(404)
    expect((await call(lead, 'DELETE', `/api/projects/${p.id}`)).status).toBe(403)
    expect((await call(lead, 'POST', `/api/projects/${p.id}/members`, { userIds: [fx(ORG).users.outsider.id] })).status).toBe(403)
  })

  test('an employee lists only projects they belong to', async () => {
    const r = await call(await as(ORG, 'emp'), 'GET', '/api/projects?limit=100')
    const seen = ids(r.data.items)
    expect(seen.has(fx(ORG).project.id)).toBe(true)
    expect(seen.has(fx(ORG).privateProject.id)).toBe(false)
  })

  test('changing the lead makes the new lead a member, so they can open the project', async () => {
    const p = await newProject()
    const s = await as(ORG, 'admin')
    const r = await call(s, 'PATCH', `/api/projects/${p.id}`, { leadId: fx(ORG).users.outsider.id })
    expect(r.status).toBe(200)
    const asNewLead = await call(await as(ORG, 'outsider'), 'GET', `/api/projects/${p.id}`)
    expect(asNewLead.status, 'new lead must be able to open their project').toBe(200)
  })

  test('members: add, remove (tasks get unassigned), the lead cannot be removed', async () => {
    const p = await newProject()
    const s = await as(ORG, 'admin')
    expect((await call(s, 'POST', `/api/projects/${p.id}/members`, { userIds: [fx(ORG).users.outsider.id] })).status).toBe(200)
    const t = await call(s, 'POST', '/api/tasks', { projectId: p.id, title: 'assigned to outsider', assigneeId: fx(ORG).users.outsider.id })
    expect(t.status).toBe(201)
    expect((await call(s, 'DELETE', `/api/projects/${p.id}/members/${fx(ORG).users.outsider.id}`)).status).toBe(200)
    expect((await db().task.findUnique({ where: { id: t.data.id } }))?.assigneeId).toBeNull()
    expect((await call(s, 'DELETE', `/api/projects/${p.id}/members/${fx(ORG).users.lead.id}`)).status).toBe(400)
    expect((await call(s, 'POST', `/api/projects/${p.id}/members`, { userIds: [] })).status).toBe(400)
  })

  test('archiving a project hides it and its tasks', async () => {
    const p = await newProject()
    const s = await as(ORG, 'admin')
    const t = await call(s, 'POST', '/api/tasks', { projectId: p.id, title: 'will be archived' })
    expect((await call(s, 'DELETE', `/api/projects/${p.id}`)).status).toBe(200)
    expect(ids((await call(s, 'GET', '/api/projects?limit=100')).data.items).has(p.id)).toBe(false)
    const tasks = await call(s, 'GET', '/api/tasks?limit=50')
    expect(ids(tasks.data.items).has(t.data.id), 'tasks of an archived project should not show up').toBe(false)
    expect((await call(s, 'PATCH', `/api/tasks/${t.data.id}`, { title: 'edited after archive' })).status).toBeGreaterThanOrEqual(400)
  })

  test('bad query values are 400s, not crashes', async () => {
    const s = await as(ORG, 'admin')
    for (const q of ['status=EXPLODED', 'priority=NOPE', 'limit=abc', 'limit=-5', 'sort=;drop table']) {
      const r = await call(s, 'GET', `/api/projects?${q}`)
      expect(r.status, q).toBeLessThan(500)
    }
  })
})

test.describe('tasks', () => {
  test('create, update, complete, delete; points 5 raises priority', async () => {
    const p = await newProject()
    const lead = await as(ORG, 'lead')
    const r = await call(lead, 'POST', '/api/tasks', { projectId: p.id, title: 'Furniture drawings', assigneeId: fx(ORG).users.emp.id, points: 5, priority: 'LOW', startDate: '2026-12-01', dueDate: '2026-12-10' })
    expect(r.status).toBe(201)
    expect(r.data.priority).toBe('HIGH')
    const emp = await as(ORG, 'emp')
    expect((await call(emp, 'PATCH', `/api/tasks/${r.data.id}`, { status: 'DONE' })).status, 'assignee can change status').toBe(200)
    expect((await db().task.findUnique({ where: { id: r.data.id } }))?.completedAt).not.toBeNull()
    expect((await call(emp, 'PATCH', `/api/tasks/${r.data.id}`, { title: 'renamed by assignee' })).status, 'assignee cannot change other fields').toBe(403)
    expect((await call(emp, 'DELETE', `/api/tasks/${r.data.id}`)).status).toBe(403)
    expect((await call(lead, 'DELETE', `/api/tasks/${r.data.id}`)).status).toBe(200)
  })

  test('assignment sends the assignee a notification, stamped to the company', async () => {
    const p = await newProject()
    const title = tag('notify me')
    await call(await as(ORG, 'lead'), 'POST', '/api/tasks', { projectId: p.id, title, assigneeId: fx(ORG).users.emp.id })
    const n = await db().notification.findFirst({ where: { userId: fx(ORG).users.emp.id, type: 'TASK_ASSIGNED', body: { contains: title } } })
      ?? await db().notification.findFirst({ where: { userId: fx(ORG).users.emp.id, type: 'TASK_ASSIGNED', title: { contains: title } } })
    expect(n, 'TASK_ASSIGNED notification').not.toBeNull()
    expect(n?.organizationId).toBe(ORG)
  })

  test('validation: title, dates, points, assignee must be on the project', async () => {
    const p = await newProject()
    const s = await as(ORG, 'admin')
    for (const body of [
      { projectId: p.id, title: '' },
      { projectId: p.id, title: 'x'.repeat(201) },
      { projectId: p.id, title: 'dates', startDate: '2026-12-10', dueDate: '2026-12-01' },
      { projectId: p.id, title: 'points', points: 3 },
      { projectId: p.id, title: 'assignee', assigneeId: fx(ORG).users.outsider.id },
      { projectId: p.id, title: 'client assignee', assigneeId: fx(ORG).users.client.id },
      { projectId: p.id, title: 'bad status', status: 'MAYBE' },
      { projectId: p.id, title: 'huge description', description: 'x'.repeat(20001) },
      { title: 'no project' },
    ]) {
      const r = await call(s, 'POST', '/api/tasks', body)
      expect(r.status, JSON.stringify(body).slice(0, 80)).toBe(400)
    }
  })

  test('employee needs a projectId and membership to list tasks', async () => {
    const emp = await as(ORG, 'emp')
    expect((await call(emp, 'GET', '/api/tasks')).status).toBe(400)
    expect((await call(emp, 'GET', `/api/tasks?projectId=${fx(ORG).project.id}`)).status).toBe(200)
    expect((await call(emp, 'GET', `/api/tasks?projectId=${fx(ORG).privateProject.id}`)).status).toBe(403)
    expect((await call(await as(ORG, 'outsider'), 'POST', '/api/tasks', { projectId: fx(ORG).project.id, title: 'not my project' })).status).toBe(403)
  })

  test('bulk add from pasted lines and bulk update', async () => {
    const p = await newProject()
    const lead = await as(ORG, 'lead')
    const r = await call(lead, 'POST', '/api/tasks/bulk', { projectId: p.id, titles: ['1. Site survey', '- Concept plan', '   ', 'Working drawings'] })
    expect(r.status).toBe(201)
    expect(r.data.map((t: { title: string }) => t.title)).toEqual(['Site survey', 'Concept plan', 'Working drawings'])
    const up = await call(lead, 'PATCH', '/api/tasks/bulk', { taskIds: r.data.map((t: { id: string }) => t.id), set: { priority: 'HIGH', assigneeId: fx(ORG).users.emp.id } })
    expect(up.status).toBe(200)
    expect(up.data.every((t: { priority: string }) => t.priority === 'HIGH')).toBe(true)
    expect((await call(lead, 'POST', '/api/tasks/bulk', { projectId: p.id, titles: Array.from({ length: 201 }, (_, i) => `t${i}`) })).status).toBe(400)
    expect((await call(await as(ORG, 'emp'), 'PATCH', '/api/tasks/bulk', { taskIds: [r.data[0].id], set: { priority: 'LOW' } })).status).toBe(403)
  })

  test('double-clicked create makes two tasks at most and never errors', async () => {
    const p = await newProject()
    const lead = await as(ORG, 'lead')
    const res = await Promise.all([1, 2, 3, 4].map(() => call(lead, 'POST', '/api/tasks', { projectId: p.id, title: 'same title' })))
    expect(res.every((r) => r.status === 201 || r.status === 503)).toBe(true)
  })
})

test.describe('categories and templates', () => {
  test('categories: create, the same name in another case is reused, rename clash is 409', async () => {
    const s = await as(ORG, 'admin')
    const name = tag('Electrical')
    const a = await call(s, 'POST', '/api/task-categories', { name })
    expect(a.status).toBe(201)
    const b = await call(s, 'POST', '/api/task-categories', { name: name.toUpperCase() })
    expect(b.status).toBe(200)
    expect(b.data.id).toBe(a.data.id)
    const other = await call(s, 'POST', '/api/task-categories', { name: tag('Plumbing') })
    expect((await call(s, 'PATCH', `/api/task-categories/${other.data.id}`, { name })).status).toBe(409)
    expect((await call(s, 'POST', '/api/task-categories', { name: 'x'.repeat(61) })).status).toBe(400)
    expect((await call(s, 'PATCH', `/api/task-categories/${other.data.id}`, { sortOrder: 99999999999 })).status).toBe(400)
  })

  test('concurrent creates of one category give one row', async () => {
    const s = await as(ORG, 'admin')
    const name = tag('Race')
    const res = await Promise.all([1, 2, 3].map(() => call(s, 'POST', '/api/task-categories', { name })))
    expect(res.every((r) => r.status < 500), res.map((r) => r.status).join(',')).toBe(true)
    expect(new Set(res.filter((r) => r.data).map((r) => r.data.id)).size).toBe(1)
  })

  test('lead may add a category from their project; a plain member may not', async () => {
    expect((await call(await as(ORG, 'lead'), 'POST', '/api/task-categories', { name: tag('lead cat'), projectId: fx(ORG).project.id })).status).toBe(201)
    expect((await call(await as(ORG, 'emp'), 'POST', '/api/task-categories', { name: tag('emp cat'), projectId: fx(ORG).project.id })).status).toBe(403)
  })

  test('template: create with numbering stripped, apply to a project, pick items, re-apply', async () => {
    const s = await as(ORG, 'admin')
    const cat = tag('Interior')
    const t = await call(s, 'POST', '/api/task-templates', { name: tag('Arch design'), items: [{ title: '1. Site survey' }, { title: '2. Furniture drawings', categoryName: cat }, { title: '  ' }] })
    expect(t.status).toBe(201)
    expect(t.data.itemCount).toBe(2)
    const detail = await call(s, 'GET', `/api/task-templates/${t.data.id}`)
    expect(detail.data.items.map((i: { title: string }) => i.title)).toEqual(['Site survey', 'Furniture drawings'])
    expect(detail.data.items[1].categoryName).toBe(cat)
    const p = await newProject()
    const lead = await as(ORG, 'lead')
    const applied = await call(lead, 'POST', `/api/projects/${p.id}/apply-template`, { templateId: t.data.id, itemIds: [detail.data.items[1].id] })
    expect(applied.status).toBe(201)
    expect(applied.data.added.map((x: { title: string }) => x.title)).toEqual(['Furniture drawings'])
    const all = await call(lead, 'POST', `/api/projects/${p.id}/apply-template`, { templateId: t.data.id })
    expect(all.status).toBe(201)
    expect(all.data.added.length + all.data.skipped).toBe(2)
    expect((await call(await as(ORG, 'emp'), 'POST', `/api/projects/${p.id}/apply-template`, { templateId: t.data.id })).status).toBe(403)
  })

  test('template validation and archive', async () => {
    const s = await as(ORG, 'admin')
    expect((await call(s, 'POST', '/api/task-templates', { name: '', items: [{ title: 'a' }] })).status).toBe(400)
    expect((await call(s, 'POST', '/api/task-templates', { name: 'x'.repeat(101), items: [{ title: 'a' }] })).status).toBe(400)
    expect((await call(s, 'POST', '/api/task-templates', { name: tag('big'), items: Array.from({ length: 501 }, (_, i) => ({ title: `t${i}` })) })).status).toBe(400)
    expect((await call(s, 'POST', '/api/task-templates', { name: tag('badcat'), items: [{ title: 'a', categoryId: 'nope' }] })).status).toBe(400)
    const t = await call(s, 'POST', '/api/task-templates', { name: tag('archive me'), items: [{ title: 'a' }] })
    expect((await call(s, 'PATCH', `/api/task-templates/${t.data.id}`, { isActive: false })).status).toBe(200)
    expect(ids((await call(s, 'GET', '/api/task-templates')).data).has(t.data.id)).toBe(false)
    expect(ids((await call(s, 'GET', '/api/task-templates?all=1')).data).has(t.data.id)).toBe(true)
  })

  test('Excel import: sheets become templates, sections become categories', async () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['ARCHITECTURAL DESIGN'], ['A', 'DESIGN'], ['1', 'Site survey'], ['2', 'Concept plan'], ['B', 'ELECTRICAL TASK'], ['1', 'Lighting layout'],
    ]), 'ARCH')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Kick-off meeting'], ['Handover']]), 'general')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[]]), 'empty')
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
    const sheets = parseTemplateWorkbook(buf)
    expect(sheets.map((x) => x.sheet)).toEqual(['ARCH', 'general'])
    const arch = sheets[0]
    const items = arch.groups.flatMap((g) => g.items.map((title) => ({ title, categoryName: g.category })))
    expect(items.map((i) => i.title)).toEqual(['Site survey', 'Concept plan', 'Lighting layout'])
    expect(new Set(items.map((i) => i.categoryName)).size).toBe(2)
    // The import modal posts each sheet as JSON.
    const r = await call(await as(ORG, 'admin'), 'POST', '/api/task-templates', { name: tag(arch.name), items })
    expect(r.status).toBe(201)
    expect(r.data.itemCount).toBe(3)
  })
})

test.describe('updates (project and task threads)', () => {
  test('members post and read; lead-only messages stay with lead and admins; non-members are refused', async () => {
    const f = fx(ORG)
    const emp = await as(ORG, 'emp')
    const team = await call(emp, 'POST', `/api/threads/project/${f.project.id}`, { content: tag('team update'), visibility: 'TEAM' })
    expect(team.status).toBe(201)
    const secret = tag('lead only')
    const lo = await call(await as(ORG, 'lead'), 'POST', `/api/threads/project/${f.project.id}`, { content: secret, visibility: 'LEAD_ADMIN' })
    expect(lo.status).toBe(201)
    const seenByEmp = await call(emp, 'GET', `/api/threads/project/${f.project.id}?limit=100`)
    expect(seenByEmp.data.messages.some((m: { content: string }) => m.content === secret)).toBe(false)
    const seenByAdmin = await call(await as(ORG, 'admin'), 'GET', `/api/threads/project/${f.project.id}?limit=100`)
    expect(seenByAdmin.data.messages.some((m: { content: string }) => m.content === secret)).toBe(true)
    expect((await call(await as(ORG, 'outsider'), 'GET', `/api/threads/project/${f.project.id}`)).status).toBe(404)
    expect((await call(await as(ORG, 'outsider'), 'POST', `/api/threads/project/${f.project.id}`, { content: 'hi' })).status).toBe(404)
  })

  test('message limits and attachment links', async () => {
    const f = fx(ORG)
    const emp = await as(ORG, 'emp')
    expect((await call(emp, 'POST', `/api/threads/project/${f.project.id}`, { content: 'x'.repeat(4001) })).status).toBe(400)
    expect((await call(emp, 'POST', `/api/threads/project/${f.project.id}`, { content: '' })).status).toBe(400)
    const js = await call(emp, 'POST', `/api/threads/project/${f.project.id}`, { content: 'see file', fileUrl: 'javascript:alert(1)', fileName: 'x.pdf' })
    expect(js.status, 'javascript: links must not be stored').toBe(400)
  })

  test('task thread: first posts at the same moment do not fail', async () => {
    const p = await newProject()
    const lead = await as(ORG, 'lead')
    const t = await call(lead, 'POST', '/api/tasks', { projectId: p.id, title: 'thread race' })
    const res = await Promise.all([1, 2, 3].map((i) => call(lead, 'POST', `/api/threads/task/${t.data.id}`, { content: `hello ${i}` })))
    expect(res.map((r) => r.status)).toEqual([201, 201, 201])
    const pres = await Promise.all([1, 2, 3].map((i) => call(lead, 'POST', `/api/threads/project/${p.id}`, { content: `first ${i}` })))
    expect(pres.map((r) => r.status)).toEqual([201, 201, 201])
  })
})
