// The third set of things the page shows: suggestions, big work laid out in parts, reminders, repeating jobs with every
// kind of day, long recordings, skills and documents, helpers that were told more, a plan that asks, and the settings.
// The real app, a real browser, a real Postgres.
//   node --import tsx --test tests/coworkers-lab/page-4.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'
import type { BrowserContext, Page } from '@playwright/test'

import { boardRound } from '../../lib/coworkers/board-round'
import { makeOffer, type NewOffer } from '../../lib/coworkers/offers'
import { skip } from '../integration/coworkers/harness'
import { PageApp } from './page-app'

// Nobody listens at this address: a recording stays "waiting", which is the moment to look at.
const app = new PageApp(4391, '.next-suite-dev-page2', { COWORKERS_SPEECH_URL: 'http://127.0.0.1:9', COWORKERS_SPEECH_KEY: 'k'.repeat(32) })
before(async () => { if (!skip) await app.start() }, { timeout: 1_200_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (!skip) await app.stop() })

const asha = { orgId: 'firm-a', userId: 'asha' }
const go = async (page: Page, at: string): Promise<void> => { await page.goto(`${app.origin}/dashboard/coworkers${at}`, { timeout: 120_000 }) }
const offer = (o: Partial<NewOffer>): Promise<unknown> => app.t.db.tx((q) => makeOffer(q, asha, { kind: 'work', source: `s-${Math.random()}`, title: 'x', why: 'x', body: {}, ...o }, new Date()))
const noWelcome = async (who: { ctx: BrowserContext }): Promise<void> => { await app.call(who, 'post', 'welcome', {}) }

test('suggestions: two at a time, a task from the person\'s own words, no is no, and a kind that is never wanted can come back', { skip, timeout: 400_000 }, async () => {
  app.look = { fit: 'fits', why: '' }
  app.play = () => 'Done.'
  const who = await app.signIn('asha')
  const { page } = who
  await noWelcome(who)
  // The cards come out of a talk, as they do in life.
  await app.begin(page, 'I will send Meera the door list by Friday')
  await page.getByLabel('Conversation').getByText('Done.').waitFor()
  const [{ id: jobId }] = await app.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "userId" = 'asha'`) as [{ id: string }]
  await offer({ kind: 'own-word', jobId, title: 'Send Meera the door list', why: 'You wrote: "I will send Meera the door list by Friday"', body: { what: 'Send Meera the door list', on: '2027-01-08', time: null, due: false } })
  await offer({ kind: 'repeat', title: 'Do this every Friday?', why: 'You asked for the same thing three Fridays in a row', body: { days: [5], goal: 'List late tasks' }, coworkerId: 'w01' })
  await offer({ kind: 'work', title: 'Look at the three tasks that are late', why: 'They have been late for a week', body: { task: 'Look at the late tasks of Lake House and say what is missing' }, jobId, coworkerId: 'w01' })
  await app.open(page)
  const all = page.getByRole('region', { name: 'Suggestions' })
  await all.getByRole('article').first().waitFor()
  assert.equal(await all.getByRole('article').count(), 2, 'calm: two, the rest on a press')
  await app.shot(page, '60-suggestions')
  await all.getByRole('button', { name: '1 more' }).click()
  assert.equal(await all.getByRole('article').count(), 3)
  const word = all.getByRole('article', { name: /door list/ })
  await word.getByRole('button', { name: 'Make a task' }).click()
  // The talk belongs to no project, so it asks which one.
  await word.getByLabel('In which project?').selectOption({ label: 'Lake House' })
  await word.getByRole('button', { name: 'Make a task' }).click()
  await word.waitFor({ state: 'detached' })
  assert.equal((await app.t.q(`SELECT 1 AS x FROM "Task" WHERE "projectId" = 'lake'`)).length, 1)
  await all.getByRole('article', { name: /every Friday/ }).getByRole('button', { name: 'No' }).click()
  await all.getByRole('article', { name: /every Friday/ }).waitFor({ state: 'detached' })
  await all.getByRole('article', { name: /three tasks/ }).getByRole('button', { name: 'Start' }).click()
  await page.getByLabel('Conversation').getByText('Done.').waitFor()
  assert.deepEqual(app.problems, [])
})

test('big work: laid out by the person, one part waits for the other, looked at, sent back and accepted', { skip, timeout: 400_000 }, async () => {
  app.look = { fit: 'fits', why: '' }
  app.play = ({ all }) => (/Leave out the annex/.test(all) ? 'Three papers are asked for. The annex is left out.' : 'Three papers are asked for: the fees, the drawings and the annex.')
  const who = await app.signIn('asha')
  const { page } = who
  await noWelcome(who)
  await app.open(page)
  await page.getByRole('button', { name: 'Too big for one job?' }).click()
  await page.getByRole('button', { name: 'Lay out big work' }).click()
  const form = page.getByRole('form', { name: 'Lay out big work' })
  await form.getByLabel('What should come out in the end?').fill('The school tender is ready to hand in')
  await form.getByLabel('Part 1', { exact: true }).fill('Read the tender papers')
  await form.getByLabel('What has to be done in part 1').fill('List every paper they ask for')
  await form.getByLabel('Part 2', { exact: true }).fill('Write the offer')
  await form.getByLabel('What has to be done in part 2').fill('Write it from the list')
  assert.equal(await form.getByLabel('Only after part 1').isChecked(), true)
  await app.shot(page, '61-big-work-form')
  await form.getByRole('button', { name: 'Start this work' }).click()
  await page.getByRole('heading', { name: 'The school tender is ready to hand in' }).waitFor()
  await page.getByText('after: Read the tender papers').waitFor()
  const round = (): Promise<number> => boardRound(app.t.db, new Date(), async () => true)
  const until = async (state: string): Promise<void> => {
    for (let i = 0; i < 100; i++) { await round(); if ((await app.t.q<{ state: string }>(`SELECT "state" FROM "CoworkerBoardCard" ORDER BY "no" LIMIT 1`))[0]!.state === state) return; await new Promise((r) => setTimeout(r, 200)) }
    throw new Error(`the first card never became ${state}`)
  }
  await until('check')
  const card = page.getByRole('list', { name: 'The cards' }).getByRole('listitem').first()
  await card.getByText('Three papers are asked for: the fees').waitFor()
  await app.shot(page, '62-big-work')
  await card.getByRole('button', { name: 'Send back' }).click()
  await card.getByLabel('What should be different?').fill('Leave out the annex')
  await card.getByRole('button', { name: 'Send back' }).click()
  await card.getByText('Working').waitFor()
  await until('check')
  await card.getByText('The annex is left out.').waitFor()
  await card.getByRole('button', { name: 'It is good' }).click()
  await card.getByText('Done', { exact: false }).first().waitFor()
  await round()
  assert.equal((await app.t.q(`SELECT 1 AS x FROM "CoworkerBoardCard" WHERE "state" = 'working'`)).length, 1, 'the next part begins only now')
  assert.deepEqual(app.problems, [])
})

test('a reminder and a repeating job "on the second Tuesday", set by hand, changed, and shown in plain words', { skip, timeout: 400_000 }, async () => {
  const who = await app.signIn('asha')
  const { page } = who
  await go(page, '?reminders=1')
  await page.getByRole('button', { name: 'New reminder' }).click()
  const form = page.getByRole('form', { name: 'New reminder' })
  await form.getByLabel('Remind me of').fill('Hand in the school tender')
  await form.getByLabel('Day', { exact: true }).fill('2027-02-10')
  await form.getByLabel('Also tell me before').selectOption('3')
  await app.shot(page, '63-reminder-form')
  await form.getByRole('button', { name: 'Save' }).click()
  await page.getByText('Hand in the school tender').first().waitFor()
  await app.shot(page, '64-reminders')
  const [d] = await app.t.q<{ on: string; daysBefore: number }>(`SELECT "on"::text AS "on", "daysBefore" FROM "CoworkerReminderDate"`)
  assert.deepEqual([d!.on.slice(0, 10), d!.daysBefore], ['2027-02-10', 3])

  await page.getByRole('group', { name: 'What starts them' }).getByRole('button', { name: 'Jobs', exact: true }).click()
  await page.getByRole('button', { name: /New repeating job/ }).click()
  await page.getByLabel('What should get done?').fill('Check which insurance ends soon')
  await page.getByLabel('How often').selectOption('month-3')
  await page.getByLabel('Which day').selectOption('2')
  await page.getByLabel('Day of the week').selectOption('2')
  await app.shot(page, '65-repeat-form')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByText(/second Tuesday/).first().waitFor()
  await app.shot(page, '66-repeats')
  const rule = async (): Promise<Record<string, unknown>> => (await app.t.q<{ rule: Record<string, unknown> }>(`SELECT "rule" FROM "CoworkerSchedule" WHERE "status" = 'on' ORDER BY "createdAt" DESC LIMIT 1`))[0]!.rule
  const was = await rule()
  assert.deepEqual([was.every, was.nth, was.day, was.months], ['month', 2, 2, 3])
  // Changing only the words leaves the days as they were.
  await page.getByRole('button', { name: /^Change/ }).first().click()
  await page.getByLabel('What should get done?').fill('Check which insurance ends within two months')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByText('ends within two months').first().waitFor()
  assert.deepEqual(await rule(), was)
  assert.deepEqual(app.problems, [])
})

test('a long recording, a skill with its words, and a document they learned from', { skip, timeout: 400_000 }, async () => {
  const who = await app.signIn('ravi')
  const { page } = who
  await noWelcome(who)
  await app.open(page)
  const sound = Buffer.concat([Buffer.from('ID3\x04\0\0\0\0\0\0', 'latin1'), Buffer.alloc(4000, 0x55)])
  await page.getByLabel('Files to attach').setInputFiles([{ name: 'site meeting.mp3', mimeType: 'audio/mpeg', buffer: sound }])
  const list = page.getByRole('region', { name: 'Recordings' })
  await list.getByText('site meeting', { exact: true }).waitFor()
  await list.getByText('Waiting to be written down').waitFor()
  await app.shot(page, '67-recording')
  page.once('dialog', (d) => void d.accept())
  await list.getByRole('button', { name: 'Remove site meeting' }).click()
  await list.waitFor({ state: 'detached' })

  await page.getByRole('button', { name: 'Skills', exact: true }).click()
  await page.getByRole('button', { name: 'Write a skill' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Issue drawings')
  await page.getByLabel('When to use it').fill('Drawings are ready to go to site')
  await page.getByLabel('Steps', { exact: true }).fill('1. Check every revision.\n2. Update the register of {project}.')
  await page.getByLabel(/What people say when they want it/).fill('Send out the drawings\nIssue the new set')
  await app.shot(page, '68-skill-form')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('button', { name: 'How Issue drawings works' }).click()
  await page.getByText('Check every revision.').first().waitFor()
  await app.shot(page, '69-skills')
  assert.deepEqual((await app.t.q<{ says: string[] }>(`SELECT "says" FROM "CoworkerSkill" WHERE "userId" = 'ravi'`)).map((s) => s.says), [['Send out the drawings', 'Issue the new set']])

  await go(page, '?document=none')
  await page.getByText('Teach them a document').waitFor()
  await page.getByLabel('Teach them a document').setInputFiles([{ name: 'stairs.txt', mimeType: 'text/plain', buffer: Buffer.from('Stairs are at least 1.2 m wide.') }])
  await page.getByLabel('When should they look in it?').fill('Questions about stairs')
  await app.shot(page, '70-documents')
  assert.deepEqual(app.problems, [])
})

test('helpers side by side: what each was asked, what it was told later, and values shown as a table; and a plan the coworker wants a yes for', { skip, timeout: 400_000 }, async () => {
  app.look = { fit: 'fits', why: '' }
  app.play = ({ who, turn }) => {
    if (who === 'aside') return 'ok'
    if (turn === 0) return { text: 'This changes many tasks.', use: [['plan.set', { steps: [{ what: 'Read all tasks' }, { what: 'Mark the ones that are finished' }], why: 'Forty tasks would change', askFirst: true }]] }
    return 'I have marked them.'
  }
  const { page } = await app.signIn('ravi')
  await app.begin(page, 'Tidy up the tasks of Lake House')
  const card = page.getByRole('region', { name: 'Wants you to see the plan' })
  await card.getByText('It wants your yes for this plan before it goes on.').waitFor()
  await app.shot(page, '71-plan-asks')
  const [job] = await app.t.q<{ id: string; modelId: string }>(`SELECT "id","modelId" FROM "CoworkerJob" WHERE "userId" = 'ravi' ORDER BY "createdAt" DESC LIMIT 1`)
  // Two helpers of the same kind, as the record holds them after such a job.
  for (const [n, goal, fields] of [[1, 'Find the price of a two-hour fire door', { Prices: 'Maker | Price\nSharma Doors | 42,000\nLake Steel | 39,500', Best: 'Lake Steel' }], [2, 'Find the price of a steel frame', null]] as const) {
    await app.t.q(`INSERT INTO "CoworkerJob" SELECT (jsonb_populate_record(j, jsonb_build_object('id', j."id" || $2, 'parentJobId', j."id", 'coworkerId', 'w03', 'goal', $3::text, 'title', NULL, 'status', 'done', 'statusReason', NULL, 'answer', $5::text, 'fields', $4::jsonb))).* FROM "CoworkerJob" j WHERE j."id" = $1`, job!.id, `-h${n}`, goal, fields && JSON.stringify(fields), n === 1 ? 'Two makers answered.' : 'No price is on the page.')
  }
  await app.t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","createdAt") VALUES ('m-told','firm-a',$1,'asks','Only makers in Pune, please.',now())`, `${job!.id}-h1`)
  await page.reload()
  const team = page.getByRole('region', { name: 'The team' })
  await team.getByText('Find the price of a steel frame').waitFor()
  await team.getByRole('button', { name: /two-hour fire door/ }).click()
  await team.getByText('Only makers in Pune, please.').waitFor()
  await team.getByRole('cell', { name: '39,500' }).waitFor()
  await app.shot(page, '72-team-values', { at: team })
  await card.getByRole('button', { name: 'Go ahead' }).click()
  await page.getByLabel('Conversation').getByText('I have marked them.').waitFor()
  assert.deepEqual(app.problems, [])
})

test('words that are too long stay in the box, and say what to do', { skip, timeout: 200_000 }, async () => {
  const who = await app.signIn('ravi')
  const { page } = who
  await app.open(page)
  const long = 'wall '.repeat(1700)
  await page.getByLabel('What should get done?').fill(long)
  await page.getByRole('button', { name: 'Send message' }).click()
  await page.getByText('Put the long part in a file and add the file.').waitFor()
  assert.equal((await page.getByLabel('What should get done?').inputValue()).length, long.length)
})

test('settings: every place opens for the person and for the admin; a rule of one\'s own; one of two devices taken off', { skip, timeout: 500_000 }, async () => {
  const mine = await app.signIn('asha')
  await go(mine.page, '?open=devices')
  const p = mine.page
  await p.getByRole('button', { name: 'Add this device' }).click()
  await p.getByText('Your only device cannot be taken off here.').waitFor()
  // A second one, as another computer would have added it.
  await app.t.q(`INSERT INTO "CoworkerPasskey" SELECT (jsonb_populate_record(k, jsonb_build_object('id', 'second', 'name', 'Old phone'))).* FROM "CoworkerPasskey" k WHERE k."userId" = 'asha' LIMIT 1`)
  await p.reload()
  await p.getByText('Old phone').waitFor()
  await app.shot(p, '73-devices')
  p.once('dialog', (d) => void d.accept())
  await p.getByRole('button', { name: /^Take off Old phone/ }).click()
  await p.getByText('Your only device cannot be taken off here.').waitFor()
  const tabs = p.getByRole('group', { name: 'Which settings' })
  for (const [name, n] of [['Ask me first', 74], ['Checks', 75], ['Words', 76], ['Usage', 77], ['Notices', 78]] as const) {
    await tabs.getByRole('button', { name, exact: true }).click()
    await p.waitForTimeout(900)
    assert.equal(await p.getByRole('alert').filter({ hasText: /\S/ }).count(), 0, `${name} opens without a fault`)
    if (name === 'Ask me first') {
      await p.getByRole('combobox').first().selectOption({ label: 'Creating or changing tasks' })
      await p.getByRole('button', { name: 'Always ask me' }).click()
      await p.getByText('Creating or changing tasks').last().waitFor()
    }
    await app.shot(p, `${n}-settings-${name.toLowerCase().replaceAll(' ', '-')}`)
  }
  const boss = await app.signIn('boss')
  await go(boss.page, '?open=rights')
  await boss.page.getByRole('group', { name: 'For admins' }).waitFor()
  for (const [name, n] of [['Rights', 80], ['Tools', 81], ['Rules', 82], ['What fails', 83]] as const) {
    await boss.page.getByRole('group', { name: 'For admins' }).getByRole('button', { name, exact: true }).click()
    await boss.page.waitForTimeout(900)
    assert.equal(await boss.page.getByRole('alert').filter({ hasText: /\S/ }).count(), 0, `${name} opens without a fault`)
    await app.shot(boss.page, `${n}-admin-${name.toLowerCase().replaceAll(' ', '-')}`)
  }
  assert.deepEqual(app.problems, [])
})

test('nothing on these pages is too faint to read', { skip }, () => { assert.deepEqual([...new Set(app.faint)], []) })
