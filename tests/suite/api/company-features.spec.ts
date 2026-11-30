/**
 * Company features: Trijya's architecture tools (payments, fee proposals, the
 * planned Task List with categories and templates) exist only for Trijya.
 * RIG 360 must not see them in the app or reach them through the API.
 */
import { expect, test } from '@playwright/test'

import { as, call } from '../support/api'
import { fx } from '../support/fixtures'

const NO = 'Not available for this company'

test('each company is told which tools it has', async () => {
  const rig = await call(await as('rig360', 'admin'), 'GET', '/api/auth/me')
  expect(rig.data.features ?? []).toEqual([])
  const tri = await call(await as('trijya', 'admin'), 'GET', '/api/auth/me')
  expect(tri.data.features).toEqual(expect.arrayContaining(['payments', 'proposals', 'taskPlanning']))
})

test('RIG 360, even its Super Admin, is refused every architecture tool', async () => {
  const f = fx('rig360')
  for (const who of ['super', 'admin'] as const) {
    const s = await as('rig360', who)
    for (const [m, path, body] of [
      ['GET', `/api/projects/${f.project.id}/payments`],
      ['POST', `/api/projects/${f.project.id}/payments`, { basis: 'FIXED', fee: '1000' }],
      ['POST', `/api/projects/${f.project.id}/payments/receipts`, { receivedOn: '2026-11-01', amount: '1', mode: 'BANK' }],
      ['GET', '/api/proposals'],
      ['POST', '/api/proposals', { client: { name: 'x' }, projectType: 'Villa', location: 'x', disciplines: ['Architecture'] }],
      ['GET', '/api/proposals/cl0nope00000000000000000/pdf'],
      ['GET', '/api/proposal-settings'],
      ['PUT', '/api/proposal-settings', {}],
      ['GET', '/api/task-templates'],
      ['POST', '/api/task-templates', { name: 'x', items: [{ title: 'a' }] }],
      ['GET', '/api/task-templates/cl0nope00000000000000000'],
      ['POST', `/api/projects/${f.project.id}/apply-template`, { templateId: 'x' }],
      ['POST', '/api/task-categories', { name: 'Electrical' }],
      ['PATCH', '/api/task-categories/cl0nope00000000000000000', { name: 'x' }],
    ] as const) {
      const r = await call(s, m, path, body)
      expect(r.status, `${who} ${m} ${path}`).toBe(403)
      expect(r.error).toBe(NO)
    }
  }
})

test('RIG 360 still lists task categories (empty) and works with plain tasks', async () => {
  const s = await as('rig360', 'admin')
  const cats = await call(s, 'GET', '/api/task-categories')
  expect(cats.status).toBe(200)
  const t = await call(s, 'POST', '/api/tasks', { projectId: fx('rig360').project.id, title: 'Plain RIG task, no assignee' })
  expect(t.status).toBe(201)
  const list = await call(s, 'GET', `/api/tasks?projectId=${fx('rig360').project.id}&limit=500`)
  expect(list.data.items.some((x: { id: string }) => x.id === t.data.id)).toBe(true)
})

test('RIG 360 is sent away from the templates and proposal print pages', async () => {
  const s = await as('rig360', 'admin')
  for (const page of ['/dashboard/projects/templates', '/print/proposals/cl0nope00000000000000000']) {
    const r = await call(s, 'GET', page)
    expect([302, 307], page).toContain(r.status)
    expect(r.headers.get('location') ?? '', page).toContain('/dashboard/projects')
  }
})

test('Trijya keeps all of them', async () => {
  const s = await as('trijya', 'admin')
  expect((await call(s, 'GET', `/api/projects/${fx('trijya').project.id}/payments`)).status).toBe(200)
  expect((await call(s, 'GET', '/api/proposals')).status).toBe(200)
  expect((await call(s, 'GET', '/api/proposal-settings')).status).toBe(200)
  expect((await call(s, 'GET', '/api/task-templates')).status).toBe(200)
  const page = await call(s, 'GET', '/dashboard/projects/templates')
  expect(page.status).toBe(200)
})
