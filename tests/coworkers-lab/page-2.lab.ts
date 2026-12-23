// What the page shows of the harder work: questions, a plan first, the team, limits, warnings, why nothing moves, the
// list of what waits, stopping everything, files, use and the record. The real app, a real browser, a real Postgres.
//   node --import tsx --test tests/coworkers-lab/page-2.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'
import { deflateSync } from 'node:zlib'

import type { Page } from '@playwright/test'

import { skip } from '../integration/coworkers/harness'
import { PageApp } from './page-app'

const app = new PageApp(4391, '.next-suite-dev-page2')
before(async () => { if (!skip) await app.start() }, { timeout: 300_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (!skip) await app.stop() })

const LETTER = { to: ['sales@doors.example'], cc: [], subject: 'Price for a two-hour fire door', text: 'Hello,\n\nPlease send your price for one two-hour fire door, 900 x 2100 mm, for Lake House.\n\nThank you,\nAsha', files: [] }
const GOAL = 'Get prices for a two-hour fire door and ask the best supplier for an offer. At most 5,000 rupees. Do not tell them who the client is.'

test('a question, then the plan, then the team at work, then a card with its warnings: all of it seen and answered', { skip, timeout: 400_000 }, async () => {
  app.look = { fit: 'unclear', why: 'You asked for an offer, but named no supplier.' }
  app.hold('research'); app.hold('letter')
  app.play = async ({ who, turn, last }) => {
    if (who === 'research') {
      if (turn === 0) return { text: 'I will look for makers near the site.', use: [['web.search', { words: 'two-hour fire door price' }]] }
      if (turn === 1) return { use: [['web.read', { address: 'https://doors.example/fire' }]] }
      await app.held('research')
      return 'Sharma & Sons sell a two-hour door for Rs. 4,850. Source: https://doors.example/fire'
    }
    if (who === 'mail') {
      if (turn === 0) return { use: [['team.question', { question: 'With GST or without?', myGuess: 'without GST' }]] }
      await app.held('letter')
      return turn === 1 ? { use: [['mail.send', LETTER]] } : 'The email has gone out.'
    }
    if (/stopped to ask you something/.test(last)) return 'With GST.'
    if (turn === 0) return { use: [['person.ask', { questions: [{ question: 'Which building is the door for?', choices: [{ choice: 'Lake House', means: 'The opening is 900 x 2100 mm', best: true }, { choice: 'Hill School', means: 'The opening must be measured first' }, 'Both'] }], why: 'The size of the opening depends on it.' }]] }
    if (turn === 1) return { use: [['plan.set', { steps: [{ what: 'Find makers of two-hour doors and their prices', who: 'w03', check: 'each price has its page' }, { what: 'Pick the best one under 5,000 rupees' }, { what: 'Ask them for an offer', who: 'w08', check: 'the client is not named' }], needsYes: ['the email to the supplier'], why: null }]] }
    if (turn === 2) return { text: 'Research looks for the doors while Email and calendar prepares the letter.', use: [['team.ask', { coworker: 'w03', task: 'Find makers of two-hour fire doors, 900 x 2100 mm, and what they cost.' }], ['team.ask', { coworker: 'w08', task: 'Write a short letter asking the best supplier for an offer.' }]] }
    if (!/"state":"done"|step 3|All 3/i.test(last) && turn === 4) return { use: [['plan.tick', { step: 1, state: 'done', note: 'Sharma & Sons, Rs. 4,850' }], ['plan.tick', { step: 2, state: 'done' }], ['plan.tick', { step: 3, state: 'done', note: 'sent to sales@doors.example' }]] }
    return 'Sharma & Sons ask Rs. 4,850 for a two-hour door. I have asked them for an offer.'
  }
  const { page } = await app.signIn('asha')
  await app.open(page)
  await page.getByRole('button', { name: 'Show me the plan first' }).click()
  await page.getByLabel('What should get done?').fill(GOAL)
  await app.shot(page, '01-plan-first')
  await page.getByRole('button', { name: 'Send message' }).click()

  const question = page.getByRole('region', { name: 'Has a question' })
  await question.getByText('Which building is the door for?').waitFor()
  await app.shot(page, '02-question')
  assert.equal(await question.getByRole('button', { name: /OK|Save it|Do it/ }).count(), 0, 'a question is never a yes')
  await question.getByRole('button', { name: /^Lake House/ }).click()

  const plan = page.getByRole('region', { name: 'Wants you to see the plan' })
  await plan.getByText('Ask them for an offer').waitFor()
  await page.getByLabel('Conversation').getByText('Lake House').waitFor() // the answer stands in the talk
  await app.shot(page, '03-plan-card')
  await plan.getByRole('button', { name: 'Go ahead' }).click()

  const team = page.getByRole('region', { name: 'The team' })
  await team.getByText('Thinking').first().waitFor()
  await app.shot(page, '04-team')
  await team.getByRole('button', { name: /Email and calendar/ }).click()
  await team.getByText('With GST or without?').waitFor()
  await team.getByText('With GST.').waitFor()
  await team.getByRole('button', { name: /Research/ }).click()
  await team.getByText('Searched the web and read a web page').click()
  await team.getByRole('button', { name: /Read https:\/\/doors\.example/ }).click()
  const back = team.getByRole('region', { name: 'What came back' })
  await back.getByText('4,850').waitFor()
  assert.doesNotMatch(await back.innerText(), /Lotus/, 'a password on a page is not shown')
  await app.shot(page, '05-team-open')

  app.release('letter')
  const card = page.getByRole('region', { name: 'Needs your OK' })
  await card.getByText('Send an email').waitFor()
  assert.match(await card.innerText(), /not clear that you asked for this/)
  assert.match(await card.innerText(), /First time to sales@doors\.example/)
  await app.shot(page, '06-yes-card', { at: card.getByRole('button', { name: 'Add this device' }) })
  await page.getByRole('list', { name: 'Your limits' }).getByRole('button', { name: /At most 5,000/ }).click()
  await page.getByRole('button', { name: 'No longer needed' }).waitFor()
  await app.shot(page, '07-limits')
  app.release('research')
  await team.getByText('Finished').first().waitFor()
  await card.getByRole('button', { name: 'Add this device' }).click()
  await card.getByRole('button', { name: 'Send it' }).click()
  await page.getByLabel('Conversation').getByText('I have asked them for an offer.').waitFor()
  assert.deepEqual(app.sent, [{ tool: 'mail.send', args: LETTER }], 'sent once')
  assert.equal(await page.getByText('3 of 3 done').count(), 1)
  await app.shot(page, '08-finished')
  assert.deepEqual(app.problems, [])
})

test('a question answered in own words, help with something, a message taken back, a side question, and a job that stopped and goes on', { skip, timeout: 400_000 }, async () => {
  const heard: string[] = []
  app.look = { fit: 'fits', why: '' }
  app.hold('work')
  app.play = async ({ who, turn, all }) => {
    if (who === 'beside') return 'EMD is the deposit you pay together with the bid. You get it back if you lose.'
    heard.push(all)
    if (turn === 0) return { use: [['person.ask', { questions: [{ question: 'Which rate shall I use for steel?', choices: [{ choice: 'This year', means: 'The bid is about 4% higher', best: true }, { choice: 'Last year', means: 'It may be too low to build for' }] }], why: 'The total depends on it.' }]] }
    if (turn === 1) return { use: [['person.help', { what: 'Sign in at tenders.example and leave the page open.', where: 'tenders.example' }]] }
    if (turn === 2) return { use: [['person.help', { what: 'Type the code that came to your phone.' }]] }
    if (turn === 3) { await app.held('work'); return { use: [['mail.search', { words: 'steel rate' }], ['mail.search', { words: 'tender fee' }]] } }
    if (/Keep going/.test(all)) return 'All is in. The total is 4 lakh.'
    return { use: [['mail.send', { ...LETTER, text: `${LETTER.text}\n\n${'More details follow here, one line for each door. '.repeat(20)}` }]] }
  }
  const { page } = await app.signIn('ravi')
  await app.begin(page, 'Fill in the tender for Hill School and send it to sales@doors.example.', 'Email and calendar')

  const question = page.getByRole('region', { name: 'Has a question' })
  await question.getByText('It may be too low to build for').waitFor()
  await page.getByRole('navigation', { name: 'Jobs' }).getByText('Which rate shall I use for steel?').waitFor()
  await app.shot(page, '10-choices')
  await question.getByLabel('Your own answer').fill('The middle of both')
  await question.getByRole('button', { name: 'Send this answer' }).click()

  const help = page.getByRole('region', { name: 'Needs you' })
  await help.getByText('Sign in at tenders.example').waitFor()
  assert.match(heard.at(-1)!, /The middle of both/, 'the coworker goes on with exactly that answer')
  await app.shot(page, '11-help')
  await help.getByLabel('Add a word (optional)').fill('It is the new site')
  await help.getByRole('button', { name: 'I did it' }).click()
  await help.getByText('Type the code that came to your phone.').waitFor()
  assert.match(heard.at(-1)!, /The person says it is done\. They wrote: "It is the new site"/)
  await help.getByRole('button', { name: 'I can’t' }).or(help.getByRole('button', { name: "I can't" })).click()
  await page.getByText('Thinking').waitFor()
  assert.match(heard.at(-1)!, /The person cannot do this now\./)

  const box = page.getByLabel('Message Email and calendar')
  await box.fill('Use the blue form')
  await page.getByRole('button', { name: 'Send message' }).click()
  await page.getByText('Reads this at its next step').waitFor()
  await page.getByRole('button', { name: 'Take back' }).click()
  await page.getByText('Reads this at its next step').waitFor({ state: 'detached' })
  assert.equal(await box.inputValue(), 'Use the blue form', 'the words come back into the box')
  await box.fill('What does EMD mean?')
  await page.getByRole('button', { name: 'Just ask' }).click()
  await page.getByRole('button', { name: 'Send message' }).click()
  const beside = page.getByRole('region', { name: 'A side question' })
  await beside.getByText('EMD is the deposit').waitFor()
  await box.fill('How far are you?')
  await page.getByRole('button', { name: 'Send message' }).click()
  await beside.getByText('2 steps are done so far.').or(beside.getByText(/so far\.|just begun/)).first().waitFor()
  assert.equal(await beside.getByRole('button', { name: 'Ask Email and calendar itself' }).count(), 1, 'only where code answered')
  await app.shot(page, '12-beside')

  await box.fill('half a thou')
  await page.getByRole('button', { name: 'New job' }).click()
  assert.equal(await page.getByLabel('What should get done?').inputValue(), '', 'each talk keeps its own')
  await page.getByRole('navigation', { name: 'Jobs' }).getByText('Fill in the tender').click()
  await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message Email and calendar"]')?.value === 'half a thou')
  await box.fill('')

  app.release('work')
  const card = page.getByRole('region', { name: 'Needs your OK' })
  await card.getByText('Send an email').waitFor()
  assert.ok(heard.every((h) => !/blue form|EMD|How far/.test(h)), 'the coworker heard none of it')
  await page.setViewportSize({ width: 390, height: 600 })
  await page.getByText('Fill in the tender for Hill School').last().scrollIntoViewIfNeeded()
  const jump = page.getByRole('button', { name: 'Needs your OK', exact: true })
  await jump.waitFor()
  await jump.click()
  await jump.waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1280, height: 900 })

  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  const ended = page.getByRole('region', { name: 'It stopped' })
  await ended.getByText('You stopped this').waitFor()
  await app.shot(page, '13-stopped')
  await ended.getByRole('button', { name: 'Keep going' }).click()
  await page.getByLabel('Conversation').getByText('The total is 4 lakh.').waitFor()
  assert.equal(await ended.count(), 0)
  await page.getByRole('navigation', { name: 'Jobs' }).getByText('The total is 4 lakh.').waitFor()
  assert.deepEqual(app.problems, [])
})

test('"I did it myself" ends a card without doing it; the second model is sent only when picked', { skip, timeout: 300_000 }, async () => {
  app.look = { fit: 'fits', why: '' }
  app.play = ({ turn, all }) => (turn === 0 ? { use: [['mail.send', LETTER]] } : /The person did this themselves/.test(all) ? 'Good, then it is done.' : 'Not heard.')
  const { page } = await app.signIn('asha')
  await app.begin(page, 'Write to sales@doors.example about the door.', 'Email and calendar')
  const card = page.getByRole('region', { name: 'Needs your OK' })
  await card.waitFor()
  // The engine will name figures it finds nowhere. Until then there is no line; the page is shown one here.
  assert.equal(await card.getByText('Not found in anything read').count(), 0)
  await page.route(/coworkers\/jobs\/[^/]+$/, async (r) => {
    const res = await r.fetch()
    const body = (await res.json()) as { data: { waiting: object[] } }
    await r.fulfill({ response: res, json: { ...body, data: { ...body.data, waiting: body.data.waiting.map((w) => ({ ...w, nowhere: ['12 lakh', '900 x 2100'] })) } } })
  })
  await page.reload()
  await page.getByRole('navigation', { name: 'Jobs' }).getByText('Write to sales@doors.example').click()
  await card.getByText('Not found in anything read for this job: 12 lakh, 900 x 2100. Check them.').waitFor()
  await app.shot(page, '12-figures-from-nowhere', { at: card })
  await page.unroute(/coworkers\/jobs\/[^/]+$/)
  const before = app.sent.length
  await card.getByRole('button', { name: 'I did it myself' }).click()
  await page.getByLabel('Conversation').getByText('Good, then it is done.').waitFor()
  assert.equal(await card.count(), 0)
  assert.equal(app.sent.length, before, 'nothing went out')
  await page.getByText('You did it yourself').first().waitFor()

  const sent: Array<Record<string, unknown>> = []
  await page.route('**/api/coworkers/jobs', async (r) => { if (r.request().method() !== 'POST') return r.continue(); sent.push(r.request().postDataJSON() as Record<string, unknown>); await r.fulfill({ status: 409, json: { data: null, error: 'no-such-model' } }) })
  await page.getByRole('button', { name: 'New job' }).click()
  await app.shot(page, '14-new-job')
  const start = async () => { await page.getByLabel('What should get done?').fill('Hello'); await Promise.all([page.waitForRequest((q) => q.method() === 'POST' && q.url().endsWith('/jobs')), page.getByRole('button', { name: 'Send message' }).click()]) }
  await start()
  await page.getByLabel('A second model for when it gets stuck').selectOption('paid')
  await start()
  assert.deepEqual(sent.map((s) => s.strongModelId ?? null), [null, 'paid'])
})

const sumOf = (b: Buffer): number => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1 } return ~c >>> 0 }
/** A small drawing: walls on white, 640 by 420. */
function drawing(): Buffer {
  const [w, h] = [640, 420]
  const rows = Array.from({ length: h }, (_y, y) => Buffer.from([0, ...Array.from({ length: w }, (_x, x) => ([60, 580].some((v) => Math.abs(x - v) < 5) && y > 50 && y < 370) || ([55, 365, 210].some((v) => Math.abs(y - v) < 5) && x > 55 && x < 585) ? 40 : 250)]))
  const part = (kind: string, data: Buffer): Buffer => { const body = Buffer.concat([Buffer.from(kind), data]); const n = Buffer.alloc(4); n.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(sumOf(body)); return Buffer.concat([n, body, c]) }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(Buffer.concat(rows))), part('IEND', Buffer.alloc(0))])
}

test('files are looked at inside the page: a table, a picture, and one on a yes card before it goes out', { skip, timeout: 400_000 }, async () => {
  app.look = { fit: 'fits', why: '' }
  app.play = ({ turn }) => (turn === 0 ? { use: [['mail.send', { ...LETTER, files: [{ id: 'f1', name: 'fees.csv' }] }]] } : 'Sent.')
  const { page } = await app.signIn('ravi')
  await app.open(page)
  await page.getByRole('group', { name: 'Your team' }).getByRole('button', { name: 'Email and calendar' }).click()
  await page.getByLabel('Files to attach').setInputFiles([{ name: 'fees.csv', mimeType: 'text/csv', buffer: Buffer.from('Item,Fee in lakh,Note\nConcept,4,"Two rounds, no more"\nDrawings,11,=1+1\nसाइट का काम,3,\n') }, { name: 'site.png', mimeType: 'image/png', buffer: drawing() }])
  await page.getByLabel('What should get done?').fill('Send the fee table to sales@doors.example')
  await page.getByRole('button', { name: 'Send message' }).click()
  const card = page.getByRole('region', { name: 'Needs your OK' })
  await card.getByText('Send an email').waitFor()
  await card.getByRole('button', { name: 'Open fees.csv' }).click()
  const look = page.getByRole('dialog', { name: 'fees.csv' })
  await look.getByRole('cell', { name: 'Two rounds, no more' }).waitFor()
  await look.getByRole('cell', { name: 'साइट का काम' }).waitFor()
  await app.shot(page, '20-file-table')
  // Notes are not lost by one wrong key.
  await look.getByRole('button', { name: 'Mark', exact: true }).click()
  await look.getByRole('button', { name: 'Mark B2, 4' }).click()
  await page.keyboard.type('Should be 5')
  await app.shot(page, '32-marks-table')
  page.once('dialog', (d) => void d.dismiss())
  await page.keyboard.press('Escape')
  assert.equal(await look.getByLabel(/B2, now/).inputValue(), 'Should be 5')
  page.once('dialog', (d) => void d.accept())
  await page.keyboard.press('Escape')
  await look.waitFor({ state: 'detached' })
  assert.equal(await card.count(), 1, 'looking is no answer')
  await page.getByRole('button', { name: 'Open site.png' }).first().click()
  const picture = page.getByRole('dialog', { name: 'site.png' })
  await picture.getByRole('img', { name: 'site.png' }).waitFor()
  assert.ok(await picture.getByRole('img').evaluate((i: HTMLImageElement) => i.naturalWidth > 0), 'the picture is drawn')
  // Two marks on the drawing, sent as one message.
  await picture.getByRole('button', { name: 'Mark', exact: true }).click()
  const canvas = picture.getByRole('button', { name: 'Mark a place on the picture' })
  const at = (await canvas.boundingBox())!
  await canvas.click({ position: { x: at.width * 0.1, y: at.height * 0.15 } })
  await page.keyboard.type('Wrong north arrow')
  await canvas.click({ position: { x: at.width * 0.5, y: at.height * 0.5 } })
  await page.keyboard.type('Write 230 mm')
  await app.shot(page, '31-marks')
  await picture.getByRole('button', { name: 'Send 2 notes' }).click()
  await picture.waitFor({ state: 'detached' })
  const said = page.getByLabel('Conversation').getByText('Notes on site.png:')
  await said.waitFor()
  assert.match(await said.innerText(), /1\. On the picture, top left \(10% from the left, 15% from the top\): Wrong north arrow\n2\. On the picture, middle \(50% from the left, 50% from the top\): Write 230 mm/)
  assert.deepEqual(app.problems, [])
})

test('what needs the person is in one list, from every job; what was remembered can be taken back', { skip, timeout: 400_000 }, async () => {
  app.look = { fit: 'fits', why: '' }
  app.play = ({ goal, turn }) => (turn > 0 ? 'All done.' : /steel/.test(goal) ? { use: [['person.ask', { questions: [{ question: 'Which rate for steel?', choices: ['This year', 'Last year'] }] }]] } : { use: [['mail.send', LETTER]] })
  const { page, ctx } = await app.signIn('boss')
  await app.begin(page, 'Work out the steel for Hill School', 'Email and calendar')
  await page.getByRole('region', { name: 'Has a question' }).waitFor()
  await page.getByRole('button', { name: 'New job' }).click()
  await page.getByRole('group', { name: 'Your team' }).getByRole('button', { name: 'Email and calendar' }).click()
  await page.getByLabel('What should get done?').fill('Write to sales@doors.example')
  await page.getByRole('button', { name: 'Send message' }).click()
  await page.getByRole('region', { name: 'Needs your OK' }).waitFor()
  await page.waitForFunction(() => document.title === '(2) Coworkers')
  await page.getByRole('navigation', { name: 'Jobs' }).getByRole('button', { name: /^Needs you \d/ }).click()
  const list = page.getByRole('region', { name: 'What needs you' })
  await list.getByRole('region', { name: 'Has a question' }).waitFor()
  assert.equal(await list.getByRole('region', { name: 'Needs your OK' }).count(), 1)
  await app.shot(page, '21-needs-you')
  await list.getByRole('button', { name: 'This year' }).click()
  await list.getByRole('region', { name: 'Has a question' }).waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.title === '(1) Coworkers')

  const [job] = await app.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "goal" LIKE 'Work out the steel%'`)
  await app.t.q(`INSERT INTO "CoworkerNote" ("id","organizationId","userId","kind","scope","topic","text","status","jobId","createdAt","changedAt") VALUES ('n-1','firm-a','boss','fact','me','Steel rates','Uses this year’s rates','kept',$1,now(),now())`, job!.id)
  await page.goto(`${app.origin}/dashboard/coworkers?job=${job!.id}`)
  await page.getByText('Will remember:').waitFor()
  await app.shot(page, '22-remembered')
  await page.getByRole('button', { name: 'Undo: Steel rates' }).click()
  await page.getByText('Will remember:').waitFor({ state: 'detached' })
  assert.equal((await app.t.q(`SELECT 1 AS x FROM "CoworkerNote" WHERE "id" = 'n-1' AND "status" = 'kept'`)).length, 0)
  // The bell leads to the card of that job.
  const [mail] = await app.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "goal" = 'Write to sales@doors.example'`)
  await page.goto(`${app.origin}/dashboard/coworkers?needs=${mail!.id}`)
  await page.getByRole('region', { name: 'Needs your OK' }).waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Needs your OK')
  await ctx.close()
  assert.deepEqual(app.problems, [])
})

test('settings: notices, usage, the record, a rule tried first; an admin stops everything, everyone sees it, and only a device check lifts it', { skip, timeout: 500_000 }, async () => {
  app.look = { fit: 'fits', why: '' }
  app.play = () => ({ use: [['mail.send', LETTER]] })
  const [boss, asha] = [await app.signIn('boss'), await app.signIn('asha')]
  await app.begin(asha.page, 'Write to sales@doors.example again', 'Email and calendar')
  await asha.page.getByRole('region', { name: 'Needs your OK' }).waitFor()
  const { page } = boss
  await app.open(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: /Only when I am needed/ }).click()
  await page.waitForFunction(() => document.querySelector('[aria-pressed="true"] span span')?.textContent === 'Only when I am needed')
  assert.deepEqual(await app.t.q(`SELECT "notices" FROM "CoworkerPerson" WHERE "userId" = 'boss'`), [{ notices: 'needed' }])
  await app.shot(page, '23-notices')
  await page.getByRole('button', { name: 'Usage', exact: true }).click()
  await page.getByText('The whole company').waitFor()
  await app.shot(page, '24-usage')
  await page.getByRole('button', { name: 'Record', exact: true }).click()
  await page.getByRole('button', { name: 'Whole company' }).click()
  await page.getByText('Why?').first().click()
  await app.shot(page, '25-record')
  await page.getByRole('button', { name: 'Check the record' }).click()
  await page.getByText(/entries fit together/).waitFor()
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download as a table' }).click()])
  assert.match(file.suggestedFilename(), /^coworkers-record.*\.csv$/)
  await page.getByRole('button', { name: 'Rules', exact: true }).click()
  await page.getByLabel('When a coworker wants to').selectOption({ label: 'Send an email' })
  await page.getByLabel('Who must say yes').selectOption({ label: 'Boss' })
  await page.getByText(/it would have asked/).waitFor()
  await app.shot(page, '26-rules')
  if (await page.getByRole('button', { name: 'Add this device first' }).count()) await page.getByRole('button', { name: 'Add this device first' }).click()
  await page.getByRole('button', { name: 'Use this rule' }).click()
  await page.getByText('Boss must say yes').waitFor()

  page.on('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await page.getByRole('button', { name: 'Stop all coworkers' }).click()
  await page.getByText(/jobs? (was|were) stopped/).waitFor()
  await app.shot(page, '27-stopped-admin')
  await asha.page.getByText('All coworkers are stopped.').waitFor()
  await asha.page.getByText('This stopped before the end').waitFor()
  await app.shot(asha.page, '28-stopped-staff')
  assert.equal(await asha.page.getByRole('region', { name: 'Needs your OK' }).count(), 0)
  await asha.page.getByRole('button', { name: 'New job' }).click()
  await asha.page.getByLabel('What should get done?').fill('Try anyway')
  await asha.page.getByRole('button', { name: 'Send message' }).click()
  await asha.page.getByText('An admin has stopped this coworker for now.').waitFor()
  assert.equal(await asha.page.getByLabel('What should get done?').inputValue(), 'Try anyway', 'the words are not lost')
  await asha.page.getByRole('button', { name: 'Settings', exact: true }).click()
  await asha.page.getByRole('button', { name: 'Stop', exact: true }).click()
  await asha.page.getByText('Stopped now').waitFor()
  assert.equal(await asha.page.getByRole('button', { name: /Stop all coworkers|work again/ }).count(), 0, 'staff can stop their own only')
  assert.equal(await asha.page.getByRole('button', { name: 'Rules', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Let them work again' }).click()
  await page.getByText('They can work again.').waitFor()
  await asha.page.getByText('All coworkers are stopped.').waitFor({ state: 'detached' })
  assert.deepEqual(app.problems, [])
})

test('a repeating job is moved from 9 to 8 and one word is changed; the next three times are shown, and how its last run ended', { skip, timeout: 300_000 }, async () => {
  app.play = () => 'Three tasks are late.'
  const { page } = await app.signIn('asha')
  await page.goto(`${app.origin}/dashboard/coworkers`, { timeout: 120_000 })
  await page.getByRole('button', { name: 'Repeating jobs' }).click()
  await page.getByRole('button', { name: 'New repeating job' }).click()
  await page.getByLabel('What should get done?').fill('List late tasks')
  await page.getByLabel('How often').selectOption('day')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByText('Every day at 9 am').waitFor()
  const [made] = await app.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerSchedule" WHERE "userId" = 'asha'`)
  // Its last run got stuck.
  await app.t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","modelId","goal","status","statusReason","scheduleId","deadlineAt","createdAt","updatedAt") SELECT 'late-1',"organizationId","userId","coworkerId","modelId","goal",'failed','stuck',"id",now(),now(),now() FROM "CoworkerSchedule" WHERE "id" = $1`, made!.id)
  await page.reload()
  await page.getByRole('button', { name: 'Repeating jobs' }).click()
  await page.getByText('Last time: could not finish, needs a look').waitFor()
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await page.getByLabel('Time', { exact: true }).fill('08:00')
  await page.getByLabel('What should get done?').fill('List overdue tasks')
  const next = page.getByText(/^Next: /)
  assert.match(await next.innerText(), /^Next: ([^·]*8:00 am[^·]*·?){3}$/i)
  await app.shot(page, '29-change-repeat')
  const [sent] = await Promise.all([page.waitForRequest('**/schedules/change'), page.getByRole('button', { name: 'Save' }).click()])
  assert.deepEqual(sent.postDataJSON(), { id: made!.id, change: { goal: 'List overdue tasks', rule: { every: 'day', time: '08:00' } } }, 'only what was changed is sent')
  await page.getByText('Every day at 8 am').waitFor()
  await page.getByRole('heading', { name: 'List overdue tasks' }).waitFor()
  await app.shot(page, '30-repeats')
  await app.t.q(`DELETE FROM "CoworkerJob" WHERE "id" = 'late-1'`)
  await app.t.q(`DELETE FROM "CoworkerSchedule"`)
})

/** Goes there with the Tab key only, and looks at each stop whether a person could see where they are. */
async function tabTo(page: Page, name: RegExp, most = 80): Promise<void> {
  const unseen: string[] = []
  for (let i = 0; i < most; i++) {
    await page.keyboard.press('Tab')
    const at = (await page.evaluate(`(() => { const e = document.activeElement; const seen = (x) => { const s = getComputedStyle(x); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none' }; let around = false; for (let x = e; x && x !== document.body; x = x.parentElement) if (x.matches(':focus-within') && parseFloat(getComputedStyle(x).borderTopWidth) > 0) { around = true; break } return { name: (e.getAttribute('aria-label') || e.labels?.[0]?.textContent || e.textContent || e.title || '').trim(), seen: seen(e) || around, mine: !!e.closest('main') } })()`)) as { name: string; seen: boolean; mine: boolean }
    if (at.mine && !at.seen) unseen.push(at.name.slice(0, 60))
    if (name.test(at.name)) { assert.deepEqual(unseen, [], 'each stop can be seen'); return }
  }
  assert.fail(`the Tab key never came to ${name}`)
}

test('with the keyboard alone: start a job, answer its question, refuse a card with a reason, open and close the settings', { skip, timeout: 300_000 }, async () => {
  app.look = { fit: 'fits', why: '' }
  await app.t.q(`DELETE FROM "CoworkerRule"`) // from the case before: here the card comes to this person
  app.play = ({ turn, all }) => (turn === 0 ? { use: [['person.ask', { questions: [{ question: 'Which door?', choices: ['The front door', 'The back door'] }] }]] } : turn === 1 ? { use: [['mail.send', LETTER]] } : /the size is wrong/.test(all) ? 'I will ask for the size first.' : 'Not heard.')
  const { page } = await app.signIn('asha')
  await app.open(page)
  await tabTo(page, /^Email and calendar/)
  await page.keyboard.press('Enter')
  await page.getByLabel('What should get done?').focus()
  await page.keyboard.type('Ask for the price of a door')
  await page.keyboard.press('Enter')
  await page.getByRole('region', { name: 'Has a question' }).getByText('Which door?').waitFor()
  await tabTo(page, /^The back door/)
  await page.keyboard.press('Enter')
  await page.getByRole('region', { name: 'Needs your OK' }).waitFor()
  await tabTo(page, /^No, because/)
  await page.keyboard.press('Enter')
  await page.keyboard.type('the size is wrong')
  await tabTo(page, /^Tell them/)
  await page.keyboard.press('Space')
  await page.getByLabel('Conversation').getByText('I will ask for the size first.').waitFor()
  await tabTo(page, /^Settings/)
  await page.keyboard.press('Enter')
  await tabTo(page, /^Usage/)
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: /^You, in / }).waitFor()
})

test('every new way in checks the person, the firm and where the request comes from', { skip, timeout: 300_000 }, async () => {
  const [asha, ravi, boss, omar] = [await app.signIn('asha'), await app.signIn('ravi'), await app.signIn('boss'), await app.signIn('omar')]
  const out = { ctx: await app.browser.newContext() }
  const [job] = await app.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "userId" = 'asha' AND "parentJobId" IS NULL ORDER BY "createdAt" LIMIT 1`)
  const [file] = await app.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerFile" WHERE "userId" = 'ravi' LIMIT 1`)
  const rule = { tool: 'mail', action: 'send', userId: null, seniorUserId: 'boss' }
  const check = { stepUpId: 'x', assertion: {} }
  const ways: Array<['get' | 'post', string, unknown?]> = [
    ['get', `files/${file!.id}/view`], ['get', 'usage'], ['get', 'record'], ['get', 'record/check'], ['post', 'record/file', {}], ['get', 'switches'], ['post', 'switches', { on: false, scope: 'all', target: 'all' }], ['post', 'stop-all', {}],
    ['get', 'rules'], ['post', 'rules/try', rule], ['post', 'rules', { rule, check }], ['post', 'rules/end', { id: 'x', hash: 'x' }], ['get', 'notices'], ['post', 'notices', { notices: 'all' }],
    ['post', `jobs/${job!.id}/forget`, { note: 'x' }], ['post', `jobs/${job!.id}/take-back`, { message: 'x' }], ['post', `jobs/${job!.id}/put-away`, {}], ['post', 'schedules/change', { id: 'x', change: { goal: 'x' } }],
  ]
  for (const [m, at, data] of ways) {
    assert.equal((await app.call(out, m, at, data)).status, 401, `${at}: nobody signed in`)
    if (m === 'post') assert.equal((await app.call(boss, m, at, data, 'https://evil.example')).status, 403, `${at}: from another site`)
    if (m === 'post') assert.equal((await app.call(boss, m, at, { ...(data as object), extra: 1 })).status, 400, `${at}: something it does not know`)
  }
  for (const who of [asha, boss, omar]) assert.equal((await app.call(who, 'get', `files/${file!.id}/view`)).status, 404)
  assert.equal((await app.call(ravi, 'get', `files/${file!.id}/view`)).status, 200)
  for (const who of [ravi, boss, omar]) for (const [at, data] of [['forget', { note: 'x' }], ['take-back', { message: 'x' }], ['put-away', {}]] as const) assert.ok([404, 409].includes((await app.call(who, 'post', `jobs/${job!.id}/${at}`, data)).status), at)
  for (const [m, at, data] of [['get', 'record/check'], ['get', 'rules'], ['post', 'rules/try', rule], ['post', 'rules', { rule, check }], ['post', 'rules/end', { id: 'x', hash: 'x' }], ['post', 'switches', { on: false, scope: 'all', target: 'all' }], ['post', 'switches', { on: true, scope: 'all', target: 'all', hash: 'x', check }]] as const) assert.equal((await app.call(asha, m, at, data)).error, 'not-allowed', at)
  assert.equal((await app.call(asha, 'get', 'switches')).data.targets, null)
  assert.equal((await app.call(boss, 'post', 'rules', { rule, check })).error, 'check-failed', 'no rule without the device')
  assert.equal((await app.call(asha, 'get', 'usage')).data.firm, null)
  assert.doesNotMatch(JSON.stringify((await app.call(asha, 'get', 'record?firm=yes&reads=yes')).data), /Ravi|Boss/)
  for (const bad of ['record?before=1', 'record?outcome=x', "record?before=2026-01-01T00:00:00.000Z|' OR 1=1", 'record?user=ravi']) assert.equal((await app.call(asha, 'get', bad)).status, 400, bad)
  assert.equal((await app.t.q(`SELECT 1 AS x FROM "CoworkerSwitch"`)).length, 0)
})

test('every word in every picture can be read, in the light and in the dark', { skip }, () => {
  assert.deepEqual([...new Set(app.faint)], [])
})
