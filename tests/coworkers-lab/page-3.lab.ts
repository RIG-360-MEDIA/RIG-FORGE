// The second set of things the page shows: the first visit, a question with a picture answered with one tap, quick
// replies, thumbs, when a plan is finished, a step taken back, the proof of a send, titles, what fills the model, and
// earlier versions of a coworker someone made. The real app, a real browser, a real Postgres.
//   node --import tsx --test tests/coworkers-lab/page-3.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'

import { skip } from '../integration/coworkers/harness'
import { CAN_CARRY_ON } from '../../lib/coworkers/words'
import { drawing } from './drawing'
import { PageApp } from './page-app'

const app = new PageApp(4391, '.next-suite-dev-page2')
before(async () => { if (!skip) await app.start() }, { timeout: 1_200_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (!skip) await app.stop() })

const LETTER = { to: ['sales@doors.example'], cc: [], subject: 'Price for a two-hour fire door', text: 'Hello,\n\nPlease send your price.\n\nThank you,\nAsha', files: [] }

test('the first visit: each step ticks when it is done, the safe job fills the box, and it goes when all is done or put away', { skip, timeout: 400_000 }, async () => {
  app.look = { fit: 'fits', why: '' }
  app.play = () => 'You can see one project, Lake House. Nothing is due this week.'
  const { page } = await app.signIn('asha')
  await app.open(page)
  const first = page.getByRole('region', { name: 'Your first visit' })
  await first.getByText('Try one safe job').waitFor()
  await app.shot(page, '40-first-visit')
  await first.getByRole('button', { name: 'Add', exact: true }).click()
  await first.getByText('Add your fingerprint, face or PIN (done)').waitFor()
  assert.equal(await first.getByRole('button', { name: 'Add', exact: true }).count(), 0)
  // The code for the add-on; the page sees by itself when it was used.
  await first.getByRole('button', { name: 'Get a code' }).click()
  await first.getByText(/Type this code in the Forge add-on/).waitFor()
  await app.shot(page, '41-first-visit-one-done')
  await app.t.q(`INSERT INTO "CoworkerComputer" ("id","organizationId","userId","kind","name","publicKey","createdAt") VALUES ('pc-asha','firm-a','asha','chrome','Chrome','p1',now())`)
  await first.getByText('Join your PC (done)').waitFor()
  await first.getByRole('button', { name: 'Try it' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some((t) => t.value.includes('Only look, change nothing')))
  await page.getByRole('button', { name: 'Send message' }).click()
  await page.getByLabel('Conversation').getByText('You can see one project').waitFor()
  await page.getByRole('button', { name: 'New job' }).click()
  await page.getByText('What should get done?').first().waitFor()
  await first.waitFor({ state: 'detached' })

  const ravi = await app.signIn('ravi')
  await app.open(ravi.page)
  const his = ravi.page.getByRole('region', { name: 'Your first visit' })
  await his.getByRole('button', { name: 'Not now' }).click()
  await his.waitFor({ state: 'detached' })
  await ravi.page.reload()
  await ravi.page.getByRole('button', { name: /^AI model/ }).first().waitFor()
  assert.equal(await his.count(), 0, 'it stays away')
  assert.deepEqual(app.problems, [])
})

test('on a phone: a question with a picture and lines of a file is answered with one tap, taken back, answered again; then a quick reply and a thumb', { skip, timeout: 400_000 }, async () => {
  app.play = ({ turn, all }) => {
    if (turn === 0) return { use: [['files.read', { file: 'f1', from: 0 }]] }
    if (turn === 1) return { text: 'The table and the drawing do not agree about door D4.', use: [['person.ask', { questions: [{ question: 'Which one is right for door D4?', show: 'f1:2-4', choices: [{ choice: 'The table', means: '900 mm', best: true }, { choice: 'The drawing', means: '1,000 mm', show: 'f2' }] }], why: 'The opening in the wall depends on it.' }]] }
    if (/Compare it with D5/.test(all)) return 'D5 is 1,000 mm in both.'
    return { text: `Door D4 is ${/The table/.test(all) ? '900' : '1,000'} mm wide. I have noted it.`, use: [['job.finish', { state: 'done', replies: ['Compare it with D5', 'Yes, send it', 'Make a door table'] }]] }
  }
  app.hold('go')
  const play = app.play
  app.play = async (a) => { if (a.turn === 2) await app.held('go'); return play(a) }
  const { page } = await app.signIn('asha', { phone: true })
  await app.open(page)
  await page.getByLabel('Files to attach').setInputFiles([{ name: 'doors.csv', mimeType: 'text/csv', buffer: Buffer.from('Door,Width,Fire\nD3,800,none\nD4,900,two hours\nD5,1000,none\n') }, { name: 'site.png', mimeType: 'image/png', buffer: drawing() }])
  await page.getByLabel('What should get done?').fill('Check the width of door D4 in the table and on the drawing')
  await page.getByRole('button', { name: 'Send message' }).click()
  const card = page.getByRole('region', { name: 'Has a question' })
  await card.getByText('Which one is right for door D4?').waitFor()
  await page.getByLabel('Conversation').getByText('do not agree about door D4').waitFor()
  await card.getByRole('button', { name: 'Open doors.csv' }).getByText(/900/).waitFor()
  await card.getByRole('button', { name: 'Open site.png' }).locator('img').waitFor()
  await app.shot(page, '42-question-with-picture', { at: card.getByRole('button', { name: /^The drawing/ }) })
  await card.getByRole('button', { name: 'Open site.png' }).click()
  await page.getByRole('dialog', { name: 'site.png' }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await card.count(), 1, 'looking is no answer')
  app.pause()
  await card.getByRole('button', { name: /^The drawing/ }).click()
  await card.waitFor({ state: 'detached' })
  await app.shot(page, '43-answer-not-read')
  await page.getByRole('button', { name: 'Take back' }).click()
  await card.getByText('Which one is right for door D4?').waitFor()
  await card.getByRole('button', { name: /^The table/ }).click()
  await card.waitFor({ state: 'detached' })
  app.goOn()
  app.release('go')
  const talk = page.getByLabel('Conversation')
  await talk.getByText('Door D4 is 900 mm wide.').waitFor()
  const could = page.getByRole('group', { name: 'You could say' })
  await could.getByRole('button', { name: 'Compare it with D5' }).waitFor()
  assert.deepEqual(await could.getByRole('button').allInnerTexts(), ['Compare it with D5', 'Make a door table'], 'never a yes')
  const down = page.getByRole('button', { name: 'Not a good answer' })
  const why = page.getByRole('form', { name: 'What was not good?' })
  // On a slow line the page reads the job again long after the press. A second press still takes the first one back.
  const slow = (url: URL): boolean => /\/api\/coworkers\/jobs\/[^/]+$/.test(url.pathname)
  await page.route(slow, async (r) => { await new Promise((f) => setTimeout(f, 3000)); await r.continue().catch(() => {}) })
  await down.click()
  await why.getByRole('button', { name: 'Close' }).click()
  assert.equal(await down.getAttribute('aria-pressed'), 'true', 'the press shows at once')
  await Promise.all([page.waitForResponse((r) => r.url().endsWith('/mark')), down.click()])
  assert.deepEqual(await app.t.q(`SELECT "good" FROM "CoworkerMark"`), [], 'the second press took it back')
  await page.unroute(slow)
  await down.click()
  await why.getByRole('button', { name: 'Not everything was done' }).click()
  await why.getByLabel('In your own words (optional)').fill('The height is missing')
  await app.shot(page, '44-thumb-down', { at: why })
  await why.getByRole('button', { name: 'Save' }).click()
  await page.getByText('Noted, thank you.').waitFor()
  assert.deepEqual(await app.t.q(`SELECT "good","why","words" FROM "CoworkerMark"`), [{ good: false, why: 'not-all', words: 'The height is missing' }])
  await app.shot(page, '45-replies-and-thumbs')
  await could.getByRole('button', { name: 'Compare it with D5' }).click()
  await talk.getByText('D5 is 1,000 mm in both.').waitFor()
  assert.equal(await could.count(), 0)
  assert.deepEqual(app.problems, [])
})

test('a plan says when it is finished; a change is taken back after its own yes; a send shows its proof; the title is short and can be changed', { skip, timeout: 400_000 }, async () => {
  app.proof = 'The mailbox keeps it as 18f3c'
  app.tasks['Order the fire doors'] = 'to do'
  app.title = 'Fire doors for Lake House'
  app.play = ({ turn, last, all }) => {
    if (/took this back/.test(last)) return 'The task is open again.'
    if (turn === 0) return { use: [['plan.set', { steps: [{ what: 'Ask the maker for a price' }, { what: 'Mark the task as done' }], finishedWhen: ['The maker has the letter', 'The task "Order the fire doors" is done'] }]] }
    if (turn === 1) return { use: [['mail.send', LETTER]] }
    if (turn === 2) return { use: [['tasks.status', { task: 'Order the fire doors', status: 'done' }], ['plan.tick', { step: 1, state: 'done' }], ['plan.tick', { step: 2, state: 'done' }]] }
    return { text: `The letter is out and the task is done.${/zzz/.test(all) ? '!' : ''}`, use: [['job.finish', { state: 'done', proof: [{ line: 1, step: 't2c0' }, { line: 2, step: 't3c0' }] }]] }
  }
  const { page } = await app.signIn('boss')
  await app.open(page)
  await page.getByRole('button', { name: 'Show me the plan first' }).click()
  await page.getByLabel('What should get done?').fill('Ask Sharma & Sons for a price for the two-hour fire doors of Lake House, and mark the task about them as done when the letter is out')
  await page.getByRole('button', { name: 'Send message' }).click()
  const plan = page.getByRole('region', { name: 'Wants you to see the plan' })
  await plan.getByRole('list', { name: 'Finished when' }).getByText('The maker has the letter').waitFor()
  await app.shot(page, '46-plan-finished-when')
  await plan.getByRole('button', { name: 'Go ahead' }).click()
  const card = page.getByRole('region', { name: 'Needs your OK' })
  await card.getByText('Send an email').waitFor()
  if (await card.getByRole('button', { name: 'Add this device' }).count()) await card.getByRole('button', { name: 'Add this device' }).click()
  await card.getByRole('button', { name: 'Send it' }).click()
  await card.getByRole('button', { name: 'Do it' }).click()
  const talk = page.getByLabel('Conversation')
  await talk.getByText('The letter is out and the task is done.').waitFor()
  assert.equal(app.tasks['Order the fire doors'], 'done')
  await talk.getByRole('list', { name: 'What was sent' }).getByText('The mailbox keeps it as 18f3c').waitFor()
  await talk.getByRole('list', { name: 'What shows that it is finished' }).getByText('shown by: Send an email to sales@doors.example').waitFor()
  await talk.getByRole('list', { name: 'What shows that it is finished' }).getByText('shown by: Mark "Order the fire doors" as done').waitFor()
  const jobs = page.getByRole('navigation', { name: 'Jobs' })
  await jobs.getByRole('button', { name: /Fire doors for Lake House/ }).waitFor()
  await talk.locator('summary').filter({ hasText: 'step' }).last().click()
  await app.shot(page, '47-proof-and-undo')

  await talk.getByRole('button', { name: 'Undo: Mark "Order the fire doors" as done' }).click()
  const back = page.getByRole('region', { name: 'Take this back?' })
  await back.getByText('Mark "Order the fire doors" as done').waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Take this back?')
  assert.equal(app.tasks['Order the fire doors'], 'done', 'nothing happens before the yes')
  await app.shot(page, '48-undo-card')
  await back.getByRole('button', { name: 'Leave it' }).click()
  await back.waitFor({ state: 'detached' })
  await talk.getByRole('button', { name: 'Undo: Mark "Order the fire doors" as done' }).click()
  await back.getByRole('button', { name: 'Take it back' }).click()
  await talk.getByText('You took this back: Mark "Order the fire doors" as done').waitFor()
  assert.equal(app.tasks['Order the fire doors'], 'to do')
  await talk.getByText('· Taken back').waitFor()
  assert.equal(await talk.getByRole('button', { name: /^Undo: Mark/ }).count(), 0)
  await app.shot(page, '49-taken-back')

  // Turned round once more. Then a colleague changes the task, and the undo leaves their work alone.
  await talk.getByRole('button', { name: 'Put it back: Mark "Order the fire doors" as done' }).click()
  const forth = page.getByRole('region', { name: 'Put this back?' })
  await forth.getByRole('button', { name: 'Put it back' }).click()
  await talk.getByText('You put this back: Mark "Order the fire doors" as done').waitFor()
  assert.equal(app.tasks['Order the fire doors'], 'done')
  app.tasks['Order the fire doors'] = 'waiting for a price'
  await talk.getByRole('button', { name: 'Undo: Mark "Order the fire doors" as done' }).click()
  await back.getByRole('button', { name: 'Take it back' }).click()
  await talk.getByText('Nothing was taken back, because it was changed since: it is "waiting for a price" now.').waitFor()
  assert.equal(app.tasks['Order the fire doors'], 'waiting for a price')
  await app.shot(page, '53-changed-since')

  await page.getByRole('button', { name: /^Fire doors for Lake House/ }).filter({ hasText: 'Change the title' }).click()
  await page.getByLabel('Title of this job').fill('Doors, first letter')
  await page.keyboard.press('Enter')
  await jobs.getByRole('button', { name: /Doors, first letter/ }).waitFor()
  await page.getByRole('button', { name: /^Doors, first letter/ }).filter({ hasText: 'Change the title' }).click()
  await page.getByLabel('Title of this job').fill('Something else')
  await page.keyboard.press('Escape')
  assert.equal(await jobs.getByRole('button', { name: /Doors, first letter/ }).count(), 1)
  assert.equal(app.sent.length, 1)
  assert.deepEqual(app.problems, [])
})

test('a job that only ran out of steps goes on with one press', { skip, timeout: 300_000 }, async () => {
  app.title = ''
  app.proof = ''
  app.play = ({ all }) => (/Go on\./.test(all) ? 'The other half of the list is done too.' : 'Half of the list is done.')
  const { page } = await app.signIn('ravi')
  await app.open(page)
  await page.getByLabel('What should get done?').fill('Make the door list for Lake House')
  await page.getByRole('button', { name: 'Send message' }).click()
  const talk = page.getByLabel('Conversation')
  await talk.getByText('Half of the list is done.').waitFor()
  await app.t.q(`UPDATE "CoworkerJob" SET "status" = 'stopped', "statusReason" = $1 WHERE "goal" = 'Make the door list for Lake House'`, CAN_CARRY_ON[1])
  const ended = page.getByRole('region', { name: 'It stopped' })
  await ended.getByText('This needs more time').waitFor()
  await app.shot(page, '54-carry-on')
  await ended.getByRole('button', { name: 'Carry on' }).click()
  await talk.getByText('The other half of the list is done too.').waitFor()
  await ended.waitFor({ state: 'detached' })
  assert.deepEqual(app.problems, [])
})

test('an admin sees what fills the model; earlier versions of an own coworker are looked at and one is put back', { skip, timeout: 400_000 }, async () => {
  const { page } = await app.signIn('boss')
  await app.open(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Record', exact: true }).click()
  await page.getByRole('button', { name: 'What fills the model' }).click()
  const fill = page.getByRole('region', { name: 'What fills the model' })
  await fill.getByText(/A job at its fullest/).waitFor()
  await app.shot(page, '50-fill', { at: fill })
  await page.getByRole('button', { name: 'Usage', exact: true }).click()
  await page.getByText(/0 of 1 marked answers were good/).waitFor()
  await app.shot(page, '51-usage-with-marks')

  await page.getByRole('button', { name: 'Make one' }).click()
  await page.getByLabel('Name').fill('Notice watcher')
  await page.getByLabel('What it does').fill('Reads city notices')
  await page.getByLabel('How it should work').fill('Look at the notice page.\nTell me about building rules.')
  await page.getByRole('button', { name: 'Make it' }).click()
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await page.getByLabel('How it should work').fill('Tell me about fees only.')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await page.getByText('Earlier versions').click()
  await page.getByText(/changed how it should work/).waitFor()
  await page.getByText(/the oldest one kept/).click()
  await page.getByText('Tell me about building rules.').first().waitFor()
  await app.shot(page, '52-versions', { at: page.getByRole('button', { name: 'Put this one back' }) })
  await page.getByRole('button', { name: 'Put this one back' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some((x) => x.value.startsWith('Look at the notice page.')))
  assert.deepEqual((await app.t.q<{ no: number; instructions: string }>(`SELECT "no","instructions" FROM "CoworkerMateVersion" ORDER BY "no"`)).map((v) => [v.no, v.instructions.split('\n')[0]]), [[1, 'Look at the notice page.'], [2, 'Tell me about fees only.'], [3, 'Look at the notice page.']])
  assert.deepEqual(app.problems, [])
})

test('the new ways in check the person, the firm and where the request comes from', { skip, timeout: 300_000 }, async () => {
  const [asha, ravi, zoya, boss] = [await app.signIn('asha'), await app.signIn('ravi'), await app.signIn('zoya'), await app.signIn('boss')]
  const [job] = await app.t.q<{ id: string; message: string; step: string }>(`SELECT j."id", (SELECT m."id" FROM "CoworkerMessage" m WHERE m."jobId" = j."id" AND m."role" = 'coworker' LIMIT 1) AS "message", (SELECT a."id" FROM "CoworkerAction" a WHERE a."jobId" = j."id" AND a."tool" = 'person' LIMIT 1) AS "step" FROM "CoworkerJob" j WHERE j."userId" = 'asha' AND j."goal" LIKE 'Check the width%'`)
  const [mate] = await app.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerMate"`)
  const [change] = await app.t.q<{ id: string; jobId: string }>(`SELECT "id","jobId" FROM "CoworkerAction" WHERE "tool" = 'tasks' AND "undoes" IS NULL`)
  const posts: Array<[string, unknown]> = [
    [`jobs/${job!.id}/mark`, { message: job!.message, good: true }], ['answer/back', { job: job!.id, id: job!.step }], ['mates/back', { id: mate!.id, no: 1, seen: 3 }], ['steps/undo', { id: change!.id }], [`jobs/${change!.jobId}/title`, { title: 'Mine now' }],
  ]
  for (const who of [ravi, zoya]) for (const [at, body] of posts) assert.ok([403, 404, 409].includes((await app.call(who, 'post', at, body)).status), `${at} is closed to others`)
  for (const [at, body] of [...posts, ['welcome', {}] as [string, unknown]]) {
    assert.equal((await app.call(boss, 'post', at, body, 'https://bad.example')).status, 403, `${at} from another site`)
    assert.ok([400, 409].includes((await app.call(boss, 'post', at, { ...(body as object), more: 1 })).status), `${at} takes nothing extra`)
  }
  assert.equal((await app.call(asha, 'get', 'record/fill')).status, 403)
  assert.equal((await app.call(boss, 'get', 'record/fill')).status, 200)
  assert.equal((await app.call(ravi, 'get', `mates/versions?id=${mate!.id}`)).status, 404)
  assert.equal((await app.call(boss, 'get', `mates/versions?id=${mate!.id}`)).status, 200)
  assert.deepEqual(await app.t.q(`SELECT "title" FROM "CoworkerJob" WHERE "id" = $1`, change!.jobId), [{ title: 'Doors, first letter' }])
})

test('every word in every picture can be read, in the light and in the dark', { skip }, () => { assert.deepEqual([...new Set(app.faint)], []) })
