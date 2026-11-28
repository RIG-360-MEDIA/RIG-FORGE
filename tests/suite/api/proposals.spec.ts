/**
 * Fee proposals in Workspace: drafting (AI wording with a standard-text
 * fallback), the fixed firm name, numbering per financial year, the PDF,
 * the status flow and accepting into a new or existing project.
 */
import { expect, test } from '@playwright/test'

import { as, call } from '../support/api'
import { BASE_URL } from '../support/env'
import { closeDb, db } from '../support/db'
import { fx, tag } from '../support/fixtures'

test.afterAll(closeDb)
test.describe.configure({ mode: 'serial' })
test.setTimeout(420_000) // a draft may try several AI providers before the standard text

const ORG = 'trijya' as const
const form = (extra: Record<string, unknown> = {}) => ({
  client: { salutation: 'Sir', name: 'Mr. Suite Client', city: 'Delhi' }, projectType: 'Villa', location: 'Mussoorie, Uttarakhand',
  disciplines: ['Architecture', 'Interior'], notes: '', ...extra,
})
const post = async (extra: Record<string, unknown> = {}) => call(await as(ORG, 'admin'), 'POST', '/api/proposals', form(extra), { timeoutMs: 400_000 })

let original: any
let a: any

test('access: admins only', async () => {
  expect((await call(null, 'GET', '/api/proposals')).status).toBe(401)
  for (const who of ['emp', 'lead', 'client'] as const) {
    expect((await call(await as(ORG, who), 'GET', '/api/proposals')).status, who).toBe(403)
    expect((await call(await as(ORG, who), 'GET', '/api/proposal-settings')).status, who).toBe(403)
  }
})

test('firm name is always Trijya Design Studio', async () => {
  const adm = await as(ORG, 'admin')
  original = (await call(adm, 'GET', '/api/proposal-settings')).data.data
  const r = await call(adm, 'PUT', '/api/proposal-settings', { ...original, firm: { ...original.firm, name: 'Some Other Studio' } })
  expect(r.status).toBe(200)
  expect(r.data.data.firm.name).toBe('Trijya Design Studio')
  expect((await call(adm, 'GET', '/api/proposal-settings')).data.data.firm.name).toBe('Trijya Design Studio')
})

test('settings validation: oversized fields and a non-image logo are refused', async () => {
  const adm = await as(ORG, 'admin')
  expect((await call(adm, 'PUT', '/api/proposal-settings', { ...original, firm: { ...original.firm, address: 'x'.repeat(301) } })).status).toBe(400)
  expect((await call(adm, 'PUT', '/api/proposal-settings', { ...original, firm: { ...original.firm, logoDataUrl: 'data:text/html;base64,PHNjcmlwdD4=' } })).status).toBe(400)
})

test('draft without a project; numbered in the current financial year; the wording says who drafted it', async () => {
  const r = await post()
  expect(r.status, r.error ?? '').toBe(201)
  a = r.data
  expect(a).toMatchObject({ projectId: null, status: 'DRAFT' })
  expect(a.refNo).toMatch(new RegExp(`/${a.fy}$`))
  expect(a.fy).toMatch(/^\d{4}-\d{2}$/)
  expect(JSON.stringify(a)).toMatch(/draftedBy|Standard text|AI/i)
  expect(((await call(await as(ORG, 'admin'), 'GET', '/api/proposals')).data as Array<{ id: string }>).some((x) => x.id === a.id)).toBe(true)
})

test('draft validation', async () => {
  const adm = await as(ORG, 'admin')
  for (const body of [
    form({ client: { name: '' } }),
    form({ projectType: '' }),
    form({ disciplines: [] }),
    form({ disciplines: ['Astrology'] }),
    form({ notes: 'x'.repeat(2001) }),
    form({ date: '2026-13-45' }),
    form({ date: '31/12/2026' }),
    form({ client: { name: 'x'.repeat(121) } }),
    form({ notes: 'Please arrange speed money for the approval.' }),
  ]) {
    const r = await call(adm, 'POST', '/api/proposals', body, { timeoutMs: 400_000 })
    expect(r.status, JSON.stringify(body).slice(0, 100)).toBe(400)
  }
})

test('PDF: a real PDF, as a download, named like Trijya’s files; employees refused', async () => {
  const adm = await as(ORG, 'admin')
  const res = await fetch(`${BASE_URL}/api/proposals/${a.id}/pdf`, { headers: { cookie: adm.cookie } })
  const bytes = Buffer.from(await res.arrayBuffer())
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe('application/pdf')
  expect(bytes.subarray(0, 4).toString()).toBe('%PDF')
  expect(bytes.length).toBeGreaterThan(5000)
  expect(res.headers.get('content-disposition') ?? '').toMatch(/^attachment; filename="\d+ - Mr\. Suite Client - Villa Proposal\.pdf"/)
  expect(res.headers.get('cache-control') ?? '').toContain('no-store')
  const inline = await fetch(`${BASE_URL}/api/proposals/${a.id}/pdf?inline=1`, { headers: { cookie: adm.cookie } })
  expect(inline.headers.get('content-disposition') ?? '').toMatch(/^inline;/)
  await inline.arrayBuffer()
  expect((await call(await as(ORG, 'emp'), 'GET', `/api/proposals/${a.id}/pdf`)).status).toBe(403)
})

test('numbering: 31 March continues the year, 1 April starts the next at 1; parallel drafts get distinct numbers', async () => {
  const now = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }))
  const year = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1 // current FY starts 1 April `year`
  const fy = (y: number) => `${y}-${String((y + 1) % 100).padStart(2, '0')}`
  const adm = await as(ORG, 'admin')
  const before = (await call(adm, 'GET', '/api/proposal-settings')).data.data.firm
  const march = await post({ date: `${year + 1}-03-31` })
  expect(march.data.fy).toBe(fy(year))
  const apr = await post({ date: `${year + 1}-04-01` })
  expect(apr.data.fy).toBe(fy(year + 1))
  const apr2 = await post({ date: `${year + 1}-04-02` })
  expect(apr2.data.serial).toBe(apr.data.serial + 1)
  const after = (await call(adm, 'GET', '/api/proposal-settings')).data.data.firm
  expect(after.nextSerialFy, 'a proposal dated next year must not take over this year’s "next number"').toBe(fy(year))
  expect(after.nextSerial).toBe(march.data.serial + 1)
  expect(before.nextSerialFy ?? fy(year)).toBe(fy(year))
  expect((await post({ date: `${year + 3}-01-01` })).status, 'more than a year ahead').toBe(400)
  const burst = await Promise.all([1, 2, 3].map(() => post()))
  expect(burst.map((b) => b.status)).toEqual([201, 201, 201])
  expect(new Set(burst.map((b) => b.data.serial)).size).toBe(3)
  for (const x of [march, apr, apr2, ...burst]) await call(adm, 'DELETE', `/api/proposals/${x.data.id}`)
})

test('status flow: edit while draft, send freezes letterhead, sent cannot be edited or deleted', async () => {
  const adm = await as(ORG, 'admin')
  const got = await call(adm, 'GET', `/api/proposals/${a.id}`)
  const content = got.data.proposal.content
  expect((await call(adm, 'PATCH', `/api/proposals/${a.id}`, { content: { ...content, subject: 'Edited subject' } })).status).toBe(200)
  expect((await call(adm, 'PATCH', `/api/proposals/${a.id}`, { status: 'DECLINED' })).status, 'draft cannot be declined').toBe(409)
  expect((await call(adm, 'PATCH', `/api/proposals/${a.id}`, { status: 'SENT' })).status).toBe(200)
  const sent = await call(adm, 'GET', `/api/proposals/${a.id}`)
  expect(sent.data.settings.firm.name).toBe('Trijya Design Studio')
  expect((await call(adm, 'PATCH', `/api/proposals/${a.id}`, { content: { ...content, subject: 'After send' } })).status).toBe(409)
  expect((await call(adm, 'DELETE', `/api/proposals/${a.id}`)).status).toBe(409)
})

test('accept creates a project with the fee schedule; accepting twice is 409', async () => {
  const adm = await as(ORG, 'admin')
  const name = tag('Accepted villa')
  expect((await call(adm, 'POST', `/api/proposals/${a.id}/accept`, { area: '0', projectName: name })).status).toBe(400)
  expect((await call(adm, 'POST', `/api/proposals/${a.id}/accept`, { area: '4000', projectName: '<b>bold</b>' })).status).toBe(400)
  const r = await call(adm, 'POST', `/api/proposals/${a.id}/accept`, { area: '4,000', landscapeAcres: '0.5', projectName: name })
  expect(r.status, r.error ?? '').toBe(200)
  expect(r.data).toMatchObject({ projectCreated: true, paymentsCreated: true })
  const proj = await db().project.findUnique({ where: { id: r.data.projectId } })
  expect(proj).toMatchObject({ name, organizationId: ORG })
  const pay = await call(adm, 'GET', `/api/projects/${r.data.projectId}/payments`)
  expect(pay.data.plan.basis).toBe('PER_SQFT')
  expect(pay.data.totals.fee).toBeGreaterThan(0)
  expect((await call(adm, 'POST', `/api/proposals/${a.id}/accept`, { area: '4,000' })).status).toBe(409)
})

test('accept into an existing project; unknown project is 404; double click accepts once', async () => {
  const adm = await as(ORG, 'admin')
  const b = (await post()).data
  const existing = (await call(adm, 'POST', '/api/projects', { name: tag('existing'), leadId: fx(ORG).users.lead.id })).data.id
  const two = await Promise.all([1, 2].map(() => call(adm, 'POST', `/api/proposals/${b.id}/accept`, { area: '2,000', projectId: existing })))
  expect(two.map((r) => r.status).sort()).toEqual([200, 409])
  expect(await db().paymentPlan.count({ where: { projectId: existing } })).toBe(1)
  const c = (await post()).data
  expect((await call(adm, 'POST', `/api/proposals/${c.id}/accept`, { area: '2,000', projectId: 'cl0nope00000000000000000' })).status).toBe(404)
  await call(adm, 'DELETE', `/api/proposals/${c.id}`)
})

test.afterAll(async () => {
  if (original) await call(await as(ORG, 'admin'), 'PUT', '/api/proposal-settings', original)
})
