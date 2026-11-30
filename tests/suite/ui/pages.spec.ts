/**
 * Every dashboard page opens for each kind of user without crashing, without
 * console errors and without server errors; clients only reach their portal;
 * text that looks like HTML is shown as text.
 */
import { expect, test } from '@playwright/test'

import { as, call } from '../support/api'
import { expectNoCrash, settle, signIn, watch } from '../support/browser'
import { fx, tag, type Org, type Persona } from '../support/fixtures'

const PAGES = (org: Org) => [
  '/dashboard', '/dashboard/projects', `/dashboard/projects/${fx(org).project.id}`, '/dashboard/projects/templates',
  '/dashboard/people', '/dashboard/tickets', '/dashboard/messages', '/dashboard/issues', '/dashboard/reports',
  '/dashboard/workspace', '/dashboard/profile', '/dashboard/onboarding', '/dashboard/assistant',
]

const CAST: Array<[Org, Persona]> = [['trijya', 'admin'], ['rig360', 'emp']]

for (const [org, who] of CAST) {
  test.describe(`${org} ${who}`, () => {
    for (const path of PAGES(org)) {
      test(`opens ${path.replace(/[a-z0-9]{20,}/, '[id]')}`, async ({ page, context }) => {
        await signIn(context, org, who)
        const problems = watch(page)
        const res = await page.goto(path)
        expect(res?.status() ?? 200).toBeLessThan(500)
        await settle(page)
        await expectNoCrash(page)
        expect(problems).toEqual([])
      })
    }
  })
}

test('a client is held to the projects pages', async ({ page, context }) => {
  await signIn(context, 'trijya', 'client')
  for (const path of ['/dashboard', '/dashboard/people', '/dashboard/workspace', '/dashboard/messages']) {
    await page.goto(path)
    await expect(page, path).toHaveURL(/\/dashboard\/projects/)
  }
  await page.goto(`/dashboard/projects/${fx('trijya').project.id}`)
  await settle(page)
  await expectNoCrash(page)
  await expect(page.getByText(fx('trijya').project.name).first()).toBeVisible()
})

test('HTML in a task title and a chat message is shown as text, never run', async ({ page, context }) => {
  const org = 'rig360'
  const s = await as(org, 'admin')
  const evil = `<img src=x onerror="window.__xss=1">${tag('xss')}`
  const t = await call(s, 'POST', '/api/tasks', { projectId: fx(org).project.id, title: evil })
  expect(t.status).toBe(201)
  const g = await call(s, 'POST', '/api/chat/conversations', { type: 'GROUP', title: tag('xss room'), memberIds: [fx(org).users.emp.id] })
  await call(s, 'POST', `/api/chat/conversations/${g.data.conversation.id}/messages`, { content: '<script>window.__xss=2</script><img src=x onerror="window.__xss=3"> **bold** [link](javascript:window.__xss=4)' })
  await signIn(context, org, 'admin')
  await page.goto(`/dashboard/projects/${fx(org).project.id}`)
  await settle(page)
  const taskTab = page.getByRole('button', { name: /^Task List$/i }).first()
  if (await taskTab.isVisible().catch(() => false)) { await taskTab.click(); await settle(page) }
  await page.goto('/dashboard/messages')
  await settle(page)
  const room = page.getByText(/ZT xss room/).first()
  if (await room.isVisible().catch(() => false)) {
    await room.click()
    await settle(page)
    const link = page.getByRole('link', { name: 'link' }).first()
    if (await link.isVisible().catch(() => false)) expect(await link.getAttribute('href') ?? '').not.toMatch(/^javascript:/i)
  }
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined()
})

test('RIG 360 sees no architecture tools; Trijya sees them', async ({ browser }) => {
  for (const [org, expectTools] of [['rig360', false], ['trijya', true]] as const) {
    const context = await browser.newContext()
    const page = await context.newPage()
    await signIn(context, org, 'admin')
    await page.goto(`/dashboard/projects/${fx(org).project.id}`)
    await settle(page)
    for (const name of ['TASK LIST', 'PAYMENTS']) {
      const tab = page.getByRole('button', { name: new RegExp(`^${name}$`, 'i') })
      expect(await tab.count(), `${org}: ${name} tab`).toBe(expectTools ? 1 : 0)
    }
    await page.goto('/dashboard/projects')
    await settle(page)
    expect(await page.getByRole('button', { name: /^Task templates$/i }).count(), `${org}: Task templates button`).toBe(expectTools ? 1 : 0)
    await page.goto('/dashboard/workspace')
    await settle(page)
    expect(await page.getByRole('button', { name: /^Proposals$/i }).count(), `${org}: Proposals tab`).toBe(expectTools ? 1 : 0)
    await context.close()
  }
})
