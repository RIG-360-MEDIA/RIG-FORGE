// Connecting Autodesk as a person does it: the real app, a real browser, a real Postgres. Autodesk's sign-in page is a page of
// our own, answered inside the browser; what the worker then does has tests of its own.
//   node --import tsx --test tests/coworkers-lab/autodesk.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'

import type { BrowserContext, Page } from '@playwright/test'

import { skip } from '../integration/coworkers/harness'
import { AdminApp } from './admin-app'

const app = new AdminApp(4397, '.next-suite-dev-autodesk')
before(async () => {
  if (skip) return
  Object.assign(process.env, { APS_CLIENT_ID: 'ForgeNumber123', APS_CLIENT_SECRET: ['Secret', 'Of', 'Forge', '123'].join('') })
  await app.start()
}, { timeout: 1_200_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (!skip) await app.stop() })

const settings = async (page: Page, tab: string): Promise<void> => {
  await page.goto(`${app.origin}/dashboard/coworkers?open=devices`)
  await page.getByRole('group', { name: tab === 'Tools' ? 'For admins' : 'Which settings' }).getByRole('button', { name: tab, exact: true }).click()
}
/** The sign-in page of Autodesk: the person says yes, or no. */
const autodesk = (ctx: BrowserContext, answer: 'yes' | 'no') => ctx.route('https://developer.api.autodesk.com/**', (r) => {
  const u = new URL(r.request().url())
  const back = new URL(u.searchParams.get('redirect_uri')!)
  back.searchParams.set('state', u.searchParams.get('state')!)
  back.searchParams.set(answer === 'yes' ? 'code' : 'error', answer === 'yes' ? 'CODE' : 'access_denied')
  return r.fulfill({ contentType: 'text/html', body: `<title>Autodesk</title><a id="go" href="${back.href.replace(/&/g, '&amp;')}">Allow</a>` })
})
const part = (page: Page) => page.getByRole('region', { name: 'Autodesk', exact: true })

test('an admin turns it on, a person connects, says no once, then yes, and disconnects', { skip, timeout: 600_000 }, async () => {
  await app.w.q(`DELETE FROM "CoworkerAutodeskSignIn"`)
  const boss = await app.open('boss')
  await settings(boss.page, 'Tools')
  const firm = boss.page.getByRole('region', { name: 'Autodesk for the company' })
  await firm.getByText('Off. Nobody can use it.').waitFor()
  await app.shot(boss.page, 'autodesk-1-admin-off')

  const asha = await app.open('asha')
  await settings(asha.page, 'Devices')
  await asha.page.waitForTimeout(1500)
  assert.equal(await part(asha.page).count(), 0, 'turned off: no empty promise')

  await firm.getByRole('button', { name: 'Turn on' }).click()
  await firm.getByText(/^On\. People connect it/).waitFor()
  await app.shot(boss.page, 'autodesk-2-admin-on')

  await settings(asha.page, 'Devices')
  await part(asha.page).getByText('Not connected.').waitFor()
  await app.shot(asha.page, 'autodesk-3-connect')
  await autodesk(asha.ctx, 'no')
  await part(asha.page).getByRole('button', { name: 'Connect Autodesk' }).click()
  const open = part(asha.page).getByRole('link', { name: 'Open Autodesk and sign in' })
  assert.equal(new URL((await open.getAttribute('href'))!).searchParams.get('scope'), 'openid email data:read')
  await app.shot(asha.page, 'autodesk-4-address')
  const [there] = await Promise.all([asha.ctx.waitForEvent('page'), open.click()])
  await there.locator('#go').click()
  await there.getByText('Autodesk did not agree to the sign-in.').first().waitFor()
  assert.equal(await there.getByText('Autodesk did not agree to the sign-in.').count(), 1, 'said once, not twice')
  assert.equal(new URL(there.url()).search, '', 'nothing of the sign-in stays in the address')
  await app.shot(there, 'autodesk-5-refused')

  await asha.ctx.unroute('https://developer.api.autodesk.com/**')
  await autodesk(asha.ctx, 'yes')
  await part(there).getByRole('checkbox', { name: /comments on issues/ }).check()
  await part(there).getByRole('button', { name: 'Connect Autodesk' }).click()
  const again = part(there).getByRole('link', { name: 'Open Autodesk and sign in' })
  assert.equal(new URL((await again.getAttribute('href'))!).searchParams.get('scope'), 'openid email data:read data:write')
  const [second] = await Promise.all([asha.ctx.waitForEvent('page'), again.click()])
  await second.locator('#go').click()
  await part(second).getByText('Almost done.').waitFor()
  // The worker's part is tested on its own; here only its result.
  await app.w.q(`UPDATE "CoworkerAutodeskSignIn" SET "status" = 'in', "code" = NULL, "verifier" = NULL, "access" = 'v1:a', "refresh" = 'v1:r', "keyEndsAt" = now() + interval '1 hour', "account" = 'asha.r@studio.example', "changedAt" = now() WHERE "userId" = 'asha'`)
  await part(second).getByText(/^Connected\./).waitFor()
  await part(second).getByText('Autodesk account: asha.r@studio.example').waitFor()
  await app.shot(second, 'autodesk-6-connected')

  const off = part(second).getByRole('button', { name: 'Disconnect Autodesk' })
  second.once('dialog', (d) => void d.dismiss())
  await off.click()
  assert.equal((await app.w.q(`SELECT 1 FROM "CoworkerAutodeskSignIn" WHERE "userId" = 'asha' AND "status" = 'in'`)).length, 1, 'whoever says no to the question stays connected')
  second.once('dialog', (d) => void d.accept())
  await off.click()
  await part(second).getByText('Not connected.').waitFor()
  assert.deepEqual(app.faint, [], 'every word can be read')
  assert.deepEqual(app.problems, [])
})
