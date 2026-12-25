// Signing in to Microsoft on the page: the switch of the firm, the parts, the way to Microsoft and back, and signing out.
// The real app, a real browser, a real Postgres. Microsoft's own page and its keys are pretend; nothing is called there.
//   node --import tsx --test tests/coworkers-lab/page-microsoft.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, afterEach, before, test } from 'node:test'
import type { BrowserContext, Page } from '@playwright/test'

import { MicrosoftKeys } from '../../lib/coworkers/microsoft-keys'
import { skip } from '../integration/coworkers/harness'
import { CLIENT, PretendMicrosoft } from '../integration/coworkers/microsoft-world'
import { PageApp } from './page-app'

const lockSecret = randomBytes(32).toString('hex')
const app = new PageApp(4391, '.next-suite-dev-page2', { MICROSOFT_CLIENT_ID: CLIENT.clientId, MICROSOFT_CLIENT_SECRET: CLIENT.clientSecret, FIELD_ENCRYPTION_KEY: lockSecret })
before(async () => { if (!skip) await app.start() }, { timeout: 1_200_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (!skip) await app.stop() })

const go = async (page: Page, at: string): Promise<void> => { await page.goto(`${app.origin}/dashboard/coworkers${at}`, { timeout: 120_000 }) }
const noWelcome = async (who: { ctx: BrowserContext }): Promise<void> => { await app.call(who, 'post', 'welcome', {}) }

test('an admin turns it on, a person signs in for the parts they want, and signs out again', { skip, timeout: 600_000 }, async () => {
  const ms = new PretendMicrosoft(Date.now)
  const keys = new MicrosoftKeys({ db: app.t.db, fetcher: ms.fetcher, ...CLIENT, lockSecret })
  const asha = await app.signIn('asha')
  await noWelcome(asha)
  const mine = asha.page.getByRole('region', { name: 'Microsoft 365' })
  await go(asha.page, '?open=devices')
  await mine.getByText('An admin has not turned Microsoft on').waitFor()

  const boss = await app.signIn('boss')
  await noWelcome(boss)
  await go(boss.page, '?open=tools')
  const firm = boss.page.getByRole('region', { name: 'Microsoft 365 for the company' })
  const on = firm.getByRole('switch', { name: 'Microsoft 365' })
  assert.equal(await on.isChecked(), false, 'off until an admin turns it on')
  await on.click()
  await firm.getByText('0 people are signed in').waitFor()
  await app.shot(boss.page, 'ms-1-firm', { at: firm })

  await go(asha.page, '?open=devices')
  const button = mine.getByRole('button', { name: 'Sign in to Microsoft' })
  assert.equal(await button.isDisabled(), true, 'nothing is chosen yet')
  await mine.getByRole('switch', { name: 'Files' }).click()
  await mine.getByRole('switch', { name: 'Outlook mail' }).click()
  await app.shot(asha.page, 'ms-2-parts', { at: mine })
  let asked = ''
  // Microsoft's own page: the person agrees there and is sent back by a link of that other site.
  await asha.ctx.route('https://login.microsoftonline.com/**', async (r) => {
    asked = r.request().url()
    const back = ms.approve(asked, 'asha@studio.example')
    await r.fulfill({ status: 200, contentType: 'text/html', body: `<a href="${app.origin}/api/coworkers/microsoft/signed-in?code=${back.code}&state=${encodeURIComponent(back.state ?? '')}">Agree</a>` })
  })
  await button.click()
  await asha.page.getByRole('link', { name: 'Agree' }).click()
  await mine.getByText('Almost done').waitFor({ timeout: 120_000 })
  assert.deepEqual(new URL(asked).searchParams.get('scope')?.split(' '), ['offline_access', 'User.Read', 'Files.ReadWrite.All', 'Sites.Read.All', 'Mail.ReadWrite', 'Mail.Send', 'MailboxSettings.Read'])
  assert.ok(!asha.page.url().includes('code'), 'the code does not stay in the address')
  assert.equal(await keys.runOne(), true)
  await mine.getByText('Signed in as').waitFor()
  await mine.getByText('asha@studio.example').waitFor()
  await app.shot(asha.page, 'ms-3-in', { at: mine })

  // The sign-in ended at Microsoft: it says so, and there are two ways on.
  await app.t.q(`UPDATE "CoworkerMicrosoft" SET "accessEndsAt" = now() - interval '1 hour'`)
  ms.refresh.clear()
  await assert.rejects(keys.key({ orgId: 'firm-a', userId: 'asha' }, 'mail'), /microsoft-connect-again/)
  await go(asha.page, '?open=devices')
  await mine.getByText('Your sign-in to Microsoft has ended').waitFor()
  await mine.getByRole('button', { name: 'Sign in again' }).waitFor()
  await app.shot(asha.page, 'ms-4-again', { at: mine })
  // The browser asks first. A no changes nothing.
  const stop = mine.getByRole('button', { name: 'Stop using Microsoft' })
  asha.page.once('dialog', (d) => void d.dismiss())
  await stop.click()
  assert.deepEqual((await keys.use({ orgId: 'firm-a', userId: 'asha' })).parts, ['files', 'mail'])
  // An admin turns it off: it says so, and the way back to Google is still there.
  await app.t.q(`UPDATE "CoworkerMicrosoftFirm" SET "on" = false`)
  await go(asha.page, '?open=devices')
  await mine.getByText('An admin has not turned Microsoft on').waitFor()
  await mine.getByText('do not go through Google unless you say so').waitFor()
  await app.shot(asha.page, 'ms-5-off', { at: mine })
  asha.page.once('dialog', (d) => void d.accept())
  await stop.click()
  await mine.getByText('do not go through Google unless you say so').waitFor({ state: 'detached' })
  assert.deepEqual((await keys.use({ orgId: 'firm-a', userId: 'asha' })).parts, [])
  assert.deepEqual(app.problems, [])
})
