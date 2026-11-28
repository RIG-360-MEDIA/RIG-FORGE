/**
 * Tickets (help requests), daily logs and weekly notes, reports, dashboards,
 * and Report-an-Issue.
 */
import { expect, test } from '@playwright/test'

import { as, call, ids } from '../support/api'
import { closeDb, db } from '../support/db'
import { fx, tag } from '../support/fixtures'

test.afterAll(closeDb)
const ORG = 'rig360' as const

async function raise(title = tag('Need help')) {
  const r = await call(await as(ORG, 'emp'), 'POST', '/api/tickets', { projectId: fx(ORG).project.id, title, description: 'The drawings folder will not open for me at all.' })
  expect(r.status, r.error ?? '').toBe(201)
  return r.data as { id: string; status: string }
}

test.describe('tickets', () => {
  test('raise -> admins are notified -> accept -> complete', async () => {
    const t = await raise()
    expect(t.status).toBe('OPEN')
    expect(await db().notification.count({ where: { userId: fx(ORG).users.admin.id, type: 'TICKET_RAISED', linkTo: { contains: t.id } } }) +
      await db().notification.count({ where: { userId: fx(ORG).users.admin.id, type: 'TICKET_RAISED', createdAt: { gte: new Date(Date.now() - 60_000) } } })).toBeGreaterThan(0)
    const admin = await as(ORG, 'admin')
    expect((await call(admin, 'POST', `/api/tickets/${t.id}/accept`)).status).toBe(200)
    expect([400, 409], 'accepting twice').toContain((await call(admin, 'POST', `/api/tickets/${t.id}/accept`)).status)
    expect([400, 409], 'cannot cancel once accepted').toContain((await call(await as(ORG, 'emp'), 'POST', `/api/tickets/${t.id}/cancel`)).status)
    expect((await call(await as(ORG, 'emp'), 'POST', `/api/tickets/${t.id}/complete`)).status).toBe(200)
    expect((await db().ticket.findUnique({ where: { id: t.id } }))?.status).toBe('COMPLETED')
    expect((await call(admin, 'POST', `/api/tickets/${t.id}/assign`, { helperId: fx(ORG).users.lead.id })).status, 'closed ticket').toBe(400)
  })

  test('raiser can cancel an open ticket; nobody else can', async () => {
    const t = await raise()
    expect((await call(await as(ORG, 'lead'), 'POST', `/api/tickets/${t.id}/cancel`)).status).toBe(403)
    expect((await call(await as(ORG, 'emp'), 'POST', `/api/tickets/${t.id}/cancel`)).status).toBe(200)
  })

  test('assign and cancel at the same moment leave one consistent outcome', async () => {
    const t = await raise()
    const [assign, cancel] = await Promise.all([
      call(await as(ORG, 'admin'), 'POST', `/api/tickets/${t.id}/assign`, { helperId: fx(ORG).users.lead.id }),
      call(await as(ORG, 'emp'), 'POST', `/api/tickets/${t.id}/cancel`),
    ])
    const row = await db().ticket.findUnique({ where: { id: t.id } })
    if (row?.status === 'CANCELLED') expect(assign.status, 'assign must not report success on a cancelled ticket').not.toBe(200)
    if (row?.status === 'ACCEPTED') expect(cancel.status).not.toBe(200)
    expect(['CANCELLED', 'ACCEPTED']).toContain(row?.status)
  })

  test('privacy: other employees cannot read a ticket; comments only by those involved', async () => {
    const t = await raise()
    expect((await call(await as(ORG, 'outsider'), 'GET', `/api/tickets/${t.id}`)).status).toBe(403)
    expect((await call(await as(ORG, 'outsider'), 'POST', `/api/tickets/${t.id}/comments`, { body: 'nosy' })).status).toBe(403)
    expect(ids((await call(await as(ORG, 'outsider'), 'GET', '/api/tickets')).data).has(t.id)).toBe(false)
    expect((await call(await as(ORG, 'emp'), 'POST', `/api/tickets/${t.id}/comments`, { body: 'more detail' })).status).toBe(201)
    expect((await call(await as(ORG, 'emp'), 'POST', `/api/tickets/${t.id}/comments`, { body: 'x'.repeat(2001) })).status).toBe(400)
  })

  test('validation and bad input', async () => {
    const emp = await as(ORG, 'emp')
    for (const body of [
      { projectId: fx(ORG).project.id, title: 'abc', description: 'long enough description here' },
      { projectId: fx(ORG).project.id, title: 'Valid title', description: 'short' },
      { projectId: 'nope', title: 'Valid title', description: 'long enough description here' },
      { projectId: fx(ORG).project.id, title: 'x'.repeat(201), description: 'long enough description here' },
      { projectId: fx(ORG).project.id, title: 'Valid title', description: 'x'.repeat(10001) },
    ]) {
      const r = await call(emp, 'POST', '/api/tickets', body)
      expect([400, 404], JSON.stringify(body).slice(0, 80)).toContain(r.status)
    }
    expect((await call(emp, 'POST', '/api/tickets', null)).status).toBe(400)
    expect((await call(emp, 'GET', '/api/tickets?status=NOPE')).status).toBe(400)
  })

  test('cannot raise a ticket on an archived project', async () => {
    const s = await as(ORG, 'admin')
    const p = await call(s, 'POST', '/api/projects', { name: tag('archived'), leadId: fx(ORG).users.lead.id, memberIds: [fx(ORG).users.emp.id] })
    await call(s, 'DELETE', `/api/projects/${p.data.id}`)
    const r = await call(await as(ORG, 'emp'), 'POST', '/api/tickets', { projectId: p.data.id, title: 'On archived', description: 'This project has been archived already.' })
    expect([400, 404]).toContain(r.status)
  })
})

test.describe('daily log and weekly note', () => {
  test('log today, read it back, bounded summary', async () => {
    const s = await as(ORG, 'lead')
    const summary = tag('Worked on drawings')
    const r = await call(s, 'POST', '/api/daily-log', { workSummary: summary, notes: 'none' })
    expect(r.status).toBe(200)
    expect((await call(s, 'GET', '/api/daily-log')).data.workSummary).toBe(summary)
    expect((await call(s, 'POST', '/api/daily-log', { workSummary: '' })).status).toBe(400)
    expect((await call(s, 'POST', '/api/daily-log', { workSummary: 'x'.repeat(2001) })).status).toBe(400)
    expect((await call(s, 'POST', '/api/daily-log', { workSummary: 'ok', notes: 'x'.repeat(20001) })).status).toBe(400)
  })

  test('two saves at once do not error', async () => {
    const s = await as(ORG, 'spare')
    const res = await Promise.all([1, 2, 3].map((i) => call(s, 'POST', '/api/daily-log', { workSummary: `parallel ${i}` })))
    expect(res.map((r) => r.status)).toEqual([200, 200, 200])
  })

  test('a week of logs: own, or for admins; not another employee’s', async () => {
    const f = fx(ORG)
    expect((await call(await as(ORG, 'lead'), 'GET', `/api/daily-log/${f.users.lead.id}/week`)).status).toBe(200)
    expect((await call(await as(ORG, 'admin'), 'GET', `/api/daily-log/${f.users.lead.id}/week`)).status).toBe(200)
    expect((await call(await as(ORG, 'emp'), 'GET', `/api/daily-log/${f.users.lead.id}/week`)).status).toBe(403)
  })

  test('weekly note is bounded', async () => {
    const s = await as(ORG, 'lead')
    expect((await call(s, 'POST', '/api/weekly-note', { content: 'x'.repeat(2001) })).status).toBe(400)
  })
})

test.describe('reports and dashboards', () => {
  test('admin generates a project report; bad dates are 400s', async () => {
    const s = await as(ORG, 'admin')
    const r = await call(s, 'POST', '/api/reports/generate', { type: 'PROJECT', dateFrom: '2026-11-01', dateTo: '2026-11-30', filterIds: [fx(ORG).project.id] }, { timeoutMs: 120_000 })
    expect([200, 201]).toContain(r.status)
    expect(r.data.id).toBeTruthy()
    expect((await call(s, 'GET', `/api/reports/${r.data.id}`)).status).toBe(200)
    for (const body of [
      { type: 'PROJECT', dateFrom: 'garbage', dateTo: '2026-11-30', filterIds: [fx(ORG).project.id] },
      { type: 'PROJECT', dateFrom: '2026-12-30', dateTo: '2026-11-01', filterIds: [fx(ORG).project.id] },
      { type: 'EMPLOYEE', dateFrom: '2026-11-01', dateTo: '2026-11-30', filterIds: 'not-an-array' },
      { type: 'EMPLOYEE', dateFrom: '2026-11-01', dateTo: '2026-11-30', filterIds: Array.from({ length: 501 }, (_, i) => `u${i}`) },
      { type: 'NONSENSE' },
    ]) {
      const bad = await call(s, 'POST', '/api/reports/generate', body)
      expect(bad.status, JSON.stringify(body).slice(0, 80)).toBe(400)
    }
    expect((await call(s, 'POST', '/api/reports/generate', null)).status).toBe(400)
  })

  test('dashboards answer for each role', async () => {
    expect((await call(await as(ORG, 'admin'), 'GET', '/api/dashboard/admin')).status).toBe(200)
    const emp = await call(await as(ORG, 'emp'), 'GET', '/api/dashboard/employee')
    expect(emp.status).toBe(200)
    expect(emp.data.myProjectsCount).toBeGreaterThanOrEqual(1)
  })
})

test.describe('report an issue', () => {
  const form = (fields: Record<string, string | Blob>) => {
    const fd = new FormData()
    for (const [k, v] of Object.entries(fields)) fd.append(k, v)
    return fd
  }

  test('file an issue without a screenshot; title is one line; it shows in the list', async () => {
    const s = await as(ORG, 'emp')
    const title = tag('Button does nothing')
    const r = await call(s, 'POST', '/api/issues', undefined, { raw: form({ title: `${title}\r\nBcc: someone@example.com`, description: 'Clicking Save on the profile page does nothing.', pageUrl: '/dashboard/profile' }) })
    expect(r.status).toBe(201)
    const row = await db().issue.findUnique({ where: { id: r.data.id } })
    expect(row?.title).not.toMatch(/[\r\n]/)
    expect(row?.organizationId).toBe(ORG)
    const list = await call(s, 'GET', '/api/issues')
    expect(list.data.items.some((i: { id: string }) => i.id === r.data.id)).toBe(true)
  })

  test('validation: title/description bounds, images only, no SVG', async () => {
    const s = await as(ORG, 'emp')
    const ok = { description: 'Something is broken on the page.' }
    expect((await call(s, 'POST', '/api/issues', undefined, { raw: form({ ...ok, title: '' }) })).status).toBe(400)
    expect((await call(s, 'POST', '/api/issues', undefined, { raw: form({ ...ok, title: 'x'.repeat(151) }) })).status).toBe(400)
    expect((await call(s, 'POST', '/api/issues', undefined, { raw: form({ title: 'Long description', description: 'x'.repeat(4001) }) })).status).toBe(400)
    const svg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'], { type: 'image/svg+xml' })
    expect((await call(s, 'POST', '/api/issues', undefined, { raw: form({ ...ok, title: 'SVG', image: new File([svg], 'x.svg', { type: 'image/svg+xml' }) }) })).status).toBe(400)
    const txt = new File(['hello'], 'x.txt', { type: 'text/plain' })
    expect((await call(s, 'POST', '/api/issues', undefined, { raw: form({ ...ok, title: 'Text', image: txt }) })).status).toBe(400)
    expect((await call(s, 'POST', '/api/issues', { title: 'json' })).status).toBe(400)
  })

  test('status changes are validated', async () => {
    const s = await as(ORG, 'admin')
    const r = await call(s, 'POST', '/api/issues', undefined, { raw: form({ title: tag('status'), description: 'Status check for the suite.' }) })
    expect((await call(s, 'PATCH', `/api/issues/${r.data.id}`, { status: 'RESOLVED' })).status).toBe(200)
    expect((await call(s, 'PATCH', `/api/issues/${r.data.id}`, { status: 'EXPLODED' })).status).toBe(400)
    expect((await call(s, 'GET', '/api/issues?status=EXPLODED')).status).toBeLessThan(500)
  })
})
