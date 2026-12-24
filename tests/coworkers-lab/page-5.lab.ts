// Looking after the coworkers, inside the page: from a talk to its report, keeping and deleting it, a repeating job of
// a colleague who left, the guide for setting up, and a stop for one person. The real app, a real browser, a real Postgres.
//   node --import tsx --test tests/coworkers-lab/page-5.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'
import type { BrowserContext, Page } from '@playwright/test'

import { offer } from '../../lib/coworkers/hand-over'
import { Schedules } from '../../lib/coworkers/schedules'
import { NO_EXTRAS } from '../../lib/coworkers/standing-set'
import { skip } from '../integration/coworkers/harness'
import { PageApp } from './page-app'

const app = new PageApp(4391, '.next-suite-dev-page2')
before(async () => { if (!skip) await app.start() }, { timeout: 1_200_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (!skip) await app.stop() })

const go = async (page: Page, at: string): Promise<void> => { await page.goto(`${app.origin}/dashboard/coworkers${at}`, { timeout: 120_000 }) }
const noWelcome = async (who: { ctx: BrowserContext }): Promise<void> => { await app.call(who, 'post', 'welcome', {}) }
const jobOf = async (goal: string): Promise<string> => (await app.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "goal" = $1 AND "parentJobId" IS NULL`, goal))[0]?.id ?? 'gone'

test('the menu of a talk: report a problem, keep it on purpose, delete it; each opens with this talk chosen', { skip, timeout: 400_000 }, async () => {
  app.play = () => 'The list is ready.'
  const who = await app.signIn('asha')
  const { page } = who
  await noWelcome(who)
  await app.begin(page, 'Make the list of doors')
  await page.getByLabel('Conversation').getByText('The list is ready.').waitFor()
  const id = await jobOf('Make the list of doors')
  const more = page.getByRole('button', { name: 'More for this talk' })
  await more.click()
  await app.shot(page, '90-job-menu')
  // By keyboard: Escape closes it and the button has the focus again.
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Report a problem' }).waitFor({ state: 'detached' })
  assert.equal(await more.evaluate((b) => b === document.activeElement), true)
  // The first line of the menu is "Go on when something comes", the second is this one.
  await page.keyboard.press('Enter'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Report a problem')
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: 'Settings' }).waitFor()
  await page.waitForFunction((v) => [...document.querySelectorAll('select')].some((s) => s.value === v), id)
  await app.shot(page, '91-report-problem')
  await go(page, `?job=${id}`)
  await more.click()
  await page.getByRole('button', { name: 'Keep or delete this talk' }).click()
  await page.getByLabel('Why').fill('For the audit')
  await page.getByRole('button', { name: 'Keep it', exact: true }).click()
  const kept = page.getByRole('list', { name: 'Kept on purpose' })
  await kept.getByText(/For the audit/).waitFor()
  await app.shot(page, '92-kept')
  await kept.getByRole('button').first().click()
  await kept.getByText(/For the audit/).waitFor({ state: 'detached' })
  await go(page, `?job=${id}`)
  await more.click()
  await page.getByRole('button', { name: 'Keep or delete this talk' }).click()
  await page.getByRole('button', { name: 'Delete this talk now' }).click()
  assert.equal(await jobOf('Make the list of doors'), id, 'the first press only asks')
  await page.getByRole('button', { name: 'Delete it', exact: true }).click()
  await page.getByRole('button', { name: /Delete this talk|Delete it/ }).waitFor({ state: 'detached' })
  assert.equal(await jobOf('Make the list of doors'), 'gone')
  assert.deepEqual(app.problems, [])
})

test('a repeating job of a colleague who left stands on the first page, with its limits, until it is answered', { skip, timeout: 300_000 }, async () => {
  const s = new Schedules({ db: app.t.db })
  const made = await s.create({ orgId: 'firm-a', userId: 'ravi' }, { kind: 'job', goal: 'Read the tender list', coworkerId: 'w03', modelId: 'qwen', projectId: null, needsComputer: false, rule: { every: 'day', time: '09:00' }, extras: { ...NO_EXTRAS, mode: 'watch' } })
  assert.ok(made.ok)
  await app.t.db.tx((q) => offer(q, 'firm-a', { scheduleId: made.id, toUserId: 'asha', byUserId: 'boss' }, new Date()))
  const who = await app.signIn('asha')
  await app.open(who.page)
  const box = who.page.getByRole('region', { name: 'Offered to you' })
  await box.getByText('It only reads and tells.').waitFor()
  await app.shot(who.page, '93-offered')
  await box.getByRole('button', { name: 'Yes, it is mine now' }).click()
  await box.waitFor({ state: 'detached' })
  assert.deepEqual((await s.list({ orgId: 'firm-a', userId: 'asha' })).map((x) => x.goal), ['Read the tender list'])
  // Nobody else sees it, and nothing stands there in its place.
  const other = await app.signIn('boss')
  await app.open(other.page)
  assert.equal(await other.page.getByRole('region', { name: 'Offered to you' }).count(), 0)
  assert.deepEqual(app.problems, [])
})

test('the guide leads to places of this page, and one person can be stopped: only that person and the admins read it', { skip, timeout: 400_000 }, async () => {
  const boss = await app.signIn('boss')
  await noWelcome(boss)
  const { page } = boss
  await go(page, '?open=setup')
  await page.getByText(/still missing|Everything is ready/).first().waitFor()
  await app.shot(page, '94-setup')
  // The words of the choices count as the words of the label, so it is found by how the label begins.
  const pick = (label: string) => page.locator('label').filter({ hasText: new RegExp(`^${label}`) }).locator('select').first()
  await page.getByRole('group', { name: 'Which part' }).getByRole('button', { name: 'Stop', exact: true }).click()
  await pick('What').selectOption({ label: 'The jobs of one person' })
  await pick('Which').selectOption({ label: 'Ravi' })
  await page.getByRole('button', { name: 'Stop it', exact: true }).click()
  await page.getByRole('button', { name: 'Stop it now' }).click()
  await page.getByRole('status').filter({ hasText: 'Stopped for now: the jobs of Ravi.' }).waitFor()
  await app.shot(page, '95-one-person-stopped')
  const ravi = await app.signIn('ravi')
  await noWelcome(ravi)
  await app.begin(ravi.page, 'Try anyway')
  await ravi.page.getByText('An admin has stopped').first().waitFor()
  assert.equal(await jobOf('Try anyway'), 'gone')
  const asha = await app.signIn('asha')
  await app.open(asha.page)
  assert.equal(await asha.page.getByText(/Stopped for now/).count(), 0, 'that a colleague was stopped is not theirs to know')
  for (const part of ['alerts', 'leave', 'setup']) { await go(asha.page, `?open=${part}`); await asha.page.getByRole('group', { name: 'Which part' }).waitFor(); assert.equal(await asha.page.getByRole('group', { name: 'Which part' }).getByRole('button').count(), 3, `${part} is not for everybody`) }
  await go(page, '?open=computers')
  await page.getByRole('group', { name: 'Which settings' }).getByRole('button', { name: 'Devices', pressed: true }).waitFor()
  assert.deepEqual(app.problems, [])
})

test('when no worker is there the page says so, and stops saying it when one is back', { skip, timeout: 400_000 }, async () => {
  const { page } = await app.signIn('asha')
  await app.t.q(`UPDATE "CoworkerAlive" SET "at" = now() - interval '1 hour'`)
  await app.open(page)
  await page.getByText('Work is standing still for the moment. We are on it.').waitFor()
  await app.shot(page, '96-standing-still')
  await app.t.q(`UPDATE "CoworkerAlive" SET "at" = now() + interval '1 day'`)
  await app.open(page)
  assert.equal(await page.getByText('Work is standing still').count(), 0)
  // One look at the server that fails is no news. Several in a row are, and the words go away with the next good one.
  let bad = 1
  const looks = '**/api/coworkers/jobs'
  await page.route(looks, (r) => (bad-- > 0 ? r.fulfill({ status: 500, json: { data: null, error: 'Something went wrong.' } }) : r.continue()))
  await page.waitForResponse((r) => r.url().endsWith('/api/coworkers/jobs') && r.status() === 500)
  assert.equal(await page.getByRole('main').getByRole('alert').count(), 0)
  await page.waitForResponse((r) => r.url().endsWith('/api/coworkers/jobs') && r.status() === 200)
  bad = 3
  await page.getByText('Forge does not answer right now. This page keeps trying.').waitFor()
  await page.getByText('Forge does not answer right now.').waitFor({ state: 'detached' })
  await page.unroute(looks)
  assert.deepEqual(app.problems, [])
})

test('nothing on these pages is too faint to read', { skip }, () => { assert.deepEqual([...new Set(app.faint)], []) })
