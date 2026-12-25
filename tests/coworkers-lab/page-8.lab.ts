// What is still open once a week, a reminder for an answer that is late, and the calendar or Google Drive starting a job;
// then the card of a changed repeating job. The real page, server, worker and database; the model and the tool are played.
//   node --import tsx --test tests/coworkers-lab/page-8.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'
import type { Page } from '@playwright/test'
import JSZip from 'jszip'
import { z } from 'zod'

import { defineAction } from '../../lib/coworkers/tools'
import { skip } from '../integration/coworkers/harness'
import { PageApp } from './page-app'

const app = new PageApp(4391, '.next-suite-dev-page2')
app.more = [{ id: 'schedules', name: 'Repeating jobs', about: 'jobs that repeat', actions: {
  change: defineAction({
    risk: 'C', describe: 'Change one.', args: z.strictObject({ schedule: z.strictObject({ id: z.string(), goal: z.string() }), goal: z.string().nullable(), rule: z.unknown(), said: z.array(z.string()) }), summary: (a) => `Change "${a.schedule.goal}"`,
    before: async () => ({ notes: [{ kind: 'info', text: 'Until now: Every day at 8 am' }] }), run: async () => ({ result: { changed: true }, label: 'work', outsideText: false }),
  }),
} }]
before(async () => { if (!skip) await app.start() }, { timeout: 1_200_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (!skip) await app.stop() })

const go = async (page: Page, at: string): Promise<void> => { await page.goto(`${app.origin}/dashboard/coworkers${at}`, { timeout: 120_000 }) }
const come = async (id: string): Promise<Page> => { const who = await app.signIn(id); await app.call(who, 'post', 'welcome', {}); return who.page }

test('the bell of the week opens what is still open, and it can be turned off', { skip, timeout: 400_000 }, async () => {
  await app.t.q(`INSERT INTO "CoworkerWeekRound" ("organizationId","userId","week","lines") VALUES ('firm-a','asha','2026-12-21',$1::jsonb)`, JSON.stringify([
    { key: 'a', kind: 'question', text: 'A question waits for you since 4 days: Which door?', link: '/dashboard/coworkers?repeats=1' },
    { key: 'b', kind: 'answer', text: 'Ravi has not answered about Q-184.', link: 'https://elsewhere.example/' },
    { key: 'c', kind: 'tip', text: 'You can hand a repeating job to a colleague.', link: '/dashboard/coworkers' },
  ]))
  const page = await come('asha')
  await go(page, '?week=1')
  const open = page.getByRole('list', { name: 'Still open' })
  await open.getByRole('link', { name: /Which door/ }).waitFor()
  assert.equal(await open.getByRole('link', { name: /Ravi/ }).count(), 0, 'nothing leads out of Forge')
  await app.shot(page, '130-this-week')
  const on = page.getByRole('switch', { name: 'Tell me once a week what is still open' })
  assert.equal(await on.isChecked(), true)
  await on.click()
  await page.waitForFunction(() => !document.querySelector<HTMLInputElement>('input[role=switch]')?.checked)
  assert.deepEqual(await app.t.q(`SELECT "off" FROM "CoworkerWeekRound" WHERE "userId" = 'asha'`), [{ off: true }])
  const other = await come('ravi')
  await go(other, '?week=1')
  await other.getByText('Nothing is open.').waitFor()
  assert.deepEqual(app.problems, [])
})

test('an answer that is late: one press writes a reminder, and then the list leads to it', { skip, timeout: 400_000 }, async () => {
  app.play = () => 'The reminder is ready as a draft. Nothing was sent.'
  await app.t.q(`INSERT INTO "CoworkerReplyWait" ("id","organizationId","userId","name","address","about","quote","until","state","since","lateAt","createdAt","changedAt") VALUES ('w1','firm-a','asha','Ravi','ravi@build.example','the drawings','Tell me when Ravi answers about the drawings',now() - interval '1 day','waiting',now() - interval '5 days',now(),now(),now())`)
  const page = await come('asha')
  await go(page, '?awaited=w1')
  await page.getByText('The day has passed and no answer was seen. Nothing was sent.').waitFor()
  await app.shot(page, '131-late-answer')
  await page.getByRole('button', { name: 'Write a reminder' }).click()
  await page.getByLabel('Conversation').getByText('The reminder is ready as a draft.').waitFor()
  await go(page, '?awaited=w1')
  await page.getByRole('button', { name: 'Open the reminder' }).click()
  await page.getByLabel('Conversation').getByText('The reminder is ready as a draft.').waitFor()
  assert.equal((await app.t.q(`SELECT 1 FROM "CoworkerJob" WHERE "title" = 'Reminder to Ravi: the drawings'`)).length, 1)
  assert.deepEqual(app.sent, [])
  assert.deepEqual(app.problems, [])
})

test('a new file in one folder of Google Drive starts a job: whose folder it is stands there, and no real Google is asked', { skip, timeout: 400_000 }, async () => {
  const page = await come('asha')
  const form = async () => { await go(page, '?watch=1'); await page.getByRole('button', { name: /New repeating job/ }).click(); await page.getByLabel('What should get done?').fill('Read the new tender papers'); await page.getByLabel('How often').selectOption('happening') }
  await form()
  await page.getByLabel('What must come in').selectOption('drive-file')
  const folder = page.getByLabel(/^Only this folder/)
  await folder.fill('Tenders'); await folder.blur()
  await page.getByText('Your Google Drive is not connected.', { exact: false }).first().waitFor()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Your Google Drive is not connected.', { exact: false }).nth(1).waitFor()
  assert.deepEqual(await app.t.q(`SELECT "id" FROM "CoworkerSchedule"`), [], 'a folder nobody could look up is not kept')
  // From here on Google's answer is played at the edge of the page.
  await page.route('**/api/coworkers/schedules/folders?*', (r) => r.fulfill({ json: { error: null, data: { folders: [
    { id: 'mine_1', name: 'Tenders', owner: 'asha@forge.test', mine: true, whose: 'you' }, { id: 'ravi_1', name: 'Tenders', owner: 'ravi@forge.test', mine: false, whose: 'firm' }, { id: 'odd_1', name: 'Tenders', owner: 'someone@elsewhere.example', mine: false, whose: 'outside' }] } } }))
  let kept: unknown = null
  await page.route('**/api/coworkers/schedules', (r) => { if (r.request().method() !== 'POST') return r.continue(); kept = r.request().postDataJSON(); return r.fulfill({ status: 409, json: { data: null, error: 'which-folder' } }) })
  await folder.fill('Tender'); await folder.fill('Tenders'); await folder.blur()
  const which = page.getByRole('group', { name: 'Which folder?' })
  await which.getByRole('button', { name: /^Of someone@elsewhere.example/ }).click()
  await page.getByText(/who is not of your company\. Whoever may put files there can start this job/).waitFor()
  await app.shot(page, '132-drive-starts-it', { at: which })
  await which.getByRole('button', { name: 'Yours' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText(/more than one folder with this name/).waitFor()
  assert.deepEqual((({ folder: f, folderId }) => [f, folderId])((kept as unknown as { extras: { folder: string; folderId: string } }).extras), ['Tenders', 'mine_1'])
  await page.unroute('**/api/coworkers/schedules')
  // The calendar: people from outside only with a tick.
  await form()
  await page.getByLabel('What must come in').selectOption('event')
  await page.getByRole('switch', { name: /^Also invitations from people outside/ }).check()
  await app.shot(page, '133-calendar-starts-it', { at: page.getByRole('switch', { name: /^Also invitations/ }) })
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Saved. You can let it run once now').waitFor()
  assert.deepEqual(await app.t.q(`SELECT "onlyIf","outsideToo" FROM "CoworkerSchedule"`), [{ onlyIf: 'event', outsideToo: true }])
  assert.deepEqual(app.problems, [])
})

test('a scanned paper and a ZIP file: the mark stands at the file, and what was left inside is told', { skip, timeout: 400_000 }, async () => {
  const zip = new JSZip()
  zip.file('offer.txt', 'Fee 1200'); zip.file('setup.exe', 'MZ')
  app.play = ({ turn }) => (turn === 0 ? { use: [['files.read', { file: 'f1', from: 0 }], ['files.unpack', { file: 'f2', only: null }]] } : 'The fee is 1200. Please check it, it comes from a scan.')
  const page = await come('asha')
  await app.open(page)
  await page.getByLabel('Files to attach').setInputFiles([{ name: 'paper.txt', mimeType: 'text/plain', buffer: Buffer.from('(read from a scan: a figure or a name may be wrong)\nFee 1200') }, { name: 'papers.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }) }])
  await page.getByText('papers.zip').first().waitFor()
  await page.getByLabel('What should get done?').fill('What is the fee?')
  await page.getByRole('button', { name: 'Send message' }).click()
  await page.getByText('Read from a scan, check figures').waitFor()
  await page.getByRole('list', { name: 'Left inside the ZIP file' }).getByText('setup.exe').waitFor()
  await app.shot(page, '136-scan-and-zip')
  assert.deepEqual(app.problems, [])
})

test('a coworker changes a repeating job: the card shows the new time as a sentence and what it was until now', { skip, timeout: 400_000 }, async () => {
  app.look = { fit: 'fits', why: '' }
  app.play = ({ turn }) => (turn === 0 ? { use: [['schedules.change', { schedule: { id: 's1', goal: 'Look for tenders' }, goal: null, rule: { every: 'day', time: '09:00' }, said: ['make it 9 am'] }]] } : 'It runs at nine from now on.')
  const page = await come('asha')
  await app.begin(page, 'Look for tenders comes too early, make it 9 am')
  const card = page.getByRole('region', { name: 'Needs your OK' })
  await card.getByText('Every day at 9 am', { exact: true }).waitFor()
  await card.getByText('Until now: Every day at 8 am').waitFor()
  assert.doesNotMatch(await card.innerText(), /"every"|09:00|Left empty/)
  await app.shot(page, '134-changed-repeat', { at: card })
  await card.getByRole('button', { name: 'Do it', exact: true }).click()
  await page.getByLabel('Conversation').getByText('It runs at nine from now on.').waitFor()
  await page.getByRole('button', { name: 'More for this talk' }).click()
  await page.getByRole('button', { name: 'Go on when something comes' }).click()
  const form = page.getByRole('form', { name: 'Go on when something comes' })
  await form.getByLabel('What must come').selectOption('event')
  assert.equal(await form.locator('label', { hasText: /^Project/ }).count(), 0)
  await form.getByRole('switch', { name: /^Also invitations from people outside/ }).waitFor()
  await app.shot(page, '135-go-on-calendar')
  assert.deepEqual(app.problems, [])
})

test('a costly model: the server asks for the yes even when the page did not know the cost yet, and nothing typed is lost', { skip, timeout: 400_000 }, async () => {
  app.play = () => 'Cement got dearer.'
  await app.t.q(`UPDATE "CoworkerModel" SET "workAllowed" = true, "paidNoTraining" = true WHERE "id" = 'paid'`)
  await app.t.q(`INSERT INTO "CoworkerBudget" ("organizationId","scope","target","limitMicros") VALUES ('firm-a','firm','*',5000000000)`)
  const page = await come('asha')
  await app.open(page)
  await page.getByRole('button', { name: /^AI model/ }).click()
  await page.getByRole('dialog', { name: 'Choose a model' }).getByRole('radio', { name: /^Paid/ }).click()
  const cost = page.getByRole('group', { name: 'What it costs' })
  await cost.waitFor()
  // As if the page had not heard of the cost: its answer is on the way, and the button is not grey.
  await page.route('**/api/coworkers/models/pick', async (r) => { const a = await r.fetch(); const b = await a.json(); for (const m of b.data.models) m.estimate = null; await r.fulfill({ response: a, json: b }) })
  const goal = page.getByLabel('What should get done?')
  await goal.fill('Sum up the news on cement')
  await cost.waitFor({ state: 'detached' })
  await page.unroute('**/api/coworkers/models/pick')
  await page.getByRole('button', { name: 'Send message' }).click()
  await page.getByText(/^Nothing was started\. Say yes to the cost first, then press again: /).waitFor()
  await cost.waitFor()
  assert.equal(await goal.inputValue(), 'Sum up the news on cement')
  assert.equal((await app.t.q(`SELECT 1 FROM "CoworkerJob" WHERE "goal" LIKE 'Sum up the news%'`)).length, 0)
  await app.shot(page, '138-cost-first')
  await cost.getByText('Yes, it may cost that much').click()
  await page.getByRole('button', { name: 'Send message' }).click()
  await page.getByLabel('Conversation').getByText('Cement got dearer.').waitFor()

  // A repeating job with the same model: the same question, and one press when it was answered.
  await go(page, '?watch=1')
  await page.getByRole('button', { name: /New repeating job/ }).click()
  await page.getByLabel('What should get done?').fill('Sum up the news on steel')
  // The head has finished three small jobs by now, so its next one is known to be cheap. Research has none.
  await page.locator('label', { hasText: /^Who/ }).locator('select').selectOption({ label: 'Research' })
  await page.getByRole('button', { name: /^AI model/ }).click()
  await page.getByRole('dialog', { name: 'Choose a model' }).getByRole('radio', { name: /^Paid/ }).click()
  await cost.waitFor()
  await page.locator('button:disabled', { hasText: /^Save$/ }).waitFor()
  await cost.getByText('Yes, it may cost that much').click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Saved. You can let it run once now').waitFor()
  assert.equal((await app.t.q(`SELECT 1 FROM "CoworkerSchedule" WHERE "goal" = 'Sum up the news on steel' AND "modelId" = 'paid'`)).length, 1)
  await app.t.q(`DELETE FROM "CoworkerBudget"`)
  await app.t.q(`UPDATE "CoworkerModel" SET "workAllowed" = false WHERE "id" = 'paid'`)
  assert.deepEqual(app.problems, [])
})

test('a press that comes too late: the card is gone, and the reason stays until the next press', { skip, timeout: 400_000 }, async () => {
  app.play = ({ turn }) => (turn === 0 ? { use: [['schedules.change', { schedule: { id: 's1', goal: 'Look for tenders' }, goal: null, rule: { every: 'day', time: '09:00' }, said: ['make it 9 am'] }]] } : 'Then not.')
  const page = await come('asha')
  await app.begin(page, 'Once more, make it 9 am')
  const card = page.getByRole('region', { name: 'Needs your OK' })
  // The answer comes when the card has gone already: the worst moment for it.
  await page.route('**/api/coworkers/no', async (r) => { await app.t.q(`UPDATE "CoworkerAction" SET "status" = 'expired' WHERE "status" = 'waiting'`); await card.waitFor({ state: 'detached' }); await r.continue() })
  await card.getByRole('button', { name: "Don't", exact: true }).click()
  await card.waitFor({ state: 'detached' })
  const why = page.locator('footer').getByRole('alert')
  await why.waitFor()
  const words = await why.innerText()
  assert.equal(words, 'This waited too long and has ended. Nothing was sent.')
  await page.waitForTimeout(6000)
  assert.equal(await why.innerText(), words)
  await app.shot(page, '137-too-late')
  await page.getByRole('button', { name: 'New job' }).click()
  await why.waitFor({ state: 'detached' })
})

test('nothing on these pages is too faint to read', { skip }, () => { assert.deepEqual([...new Set(app.faint)], []) })
