/**
 * Phone width (Pixel 7, 412 px): no page scrolls sideways, and the project
 * tabs people use on site (Task List, Payments, Updates) fit the screen.
 */
import { expect, test } from '@playwright/test'

import { expectNoCrash, horizontalOverflow, settle, signIn, watch } from '../support/browser'
import { fx } from '../support/fixtures'

const ORG = 'trijya' as const
const PAGES = () => [
  '/login', '/dashboard', '/dashboard/projects', `/dashboard/projects/${fx(ORG).project.id}`, '/dashboard/projects/templates',
  '/dashboard/people', '/dashboard/tickets', '/dashboard/messages', '/dashboard/issues', '/dashboard/reports',
  '/dashboard/workspace', '/dashboard/profile',
]

for (const path of PAGES()) {
  test(`no sideways scroll: ${path.replace(/[a-z0-9]{20,}/, '[id]')}`, async ({ page, context }) => {
    if (path !== '/login') await signIn(context, ORG, 'admin')
    const problems = watch(page)
    await page.goto(path)
    await settle(page)
    await expectNoCrash(page)
    const o = await horizontalOverflow(page)
    expect(o.scrollWidth, `page is ${o.scrollWidth}px wide on a ${o.width}px screen: ${o.culprits.join('; ')}`).toBeLessThanOrEqual(o.width + 1)
    expect(problems).toEqual([])
  })
}

test('project tabs fit the phone', async ({ page, context }) => {
  await signIn(context, ORG, 'admin')
  await page.goto(`/dashboard/projects/${fx(ORG).project.id}`)
  await settle(page)
  const seen: string[] = []
  for (const name of ['Task List', 'Payments', 'Updates', 'Overview', 'Tickets']) {
    const tab = page.getByRole('button', { name: new RegExp(`^${name}$`, 'i') }).first()
    if (!(await tab.isVisible().catch(() => false))) continue
    await tab.click()
    await settle(page)
    const o = await horizontalOverflow(page)
    expect(o.scrollWidth, `${name}: ${o.scrollWidth}px on ${o.width}px: ${o.culprits.join('; ')}`).toBeLessThanOrEqual(o.width + 1)
    seen.push(name)
  }
  expect(seen.length, 'found the project tabs').toBeGreaterThanOrEqual(2)
})

test('workspace tabs fit the phone', async ({ page, context }) => {
  await signIn(context, ORG, 'admin')
  await page.goto('/dashboard/workspace')
  await settle(page)
  for (const name of ['Proposals', 'Bylaws', 'Central', 'Files', 'Drive', 'Mail']) {
    const tab = page.getByRole('button', { name: new RegExp(`^${name}$`, 'i') }).or(page.getByRole('tab', { name: new RegExp(`^${name}$`, 'i') })).first()
    if (!(await tab.isVisible().catch(() => false))) continue
    await tab.click()
    await settle(page)
    const o = await horizontalOverflow(page)
    expect(o.scrollWidth, `${name}: ${o.scrollWidth}px on ${o.width}px: ${o.culprits.join('; ')}`).toBeLessThanOrEqual(o.width + 1)
  }
})
