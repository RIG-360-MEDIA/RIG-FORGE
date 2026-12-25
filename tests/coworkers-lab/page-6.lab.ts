// What came last to the page: notes with their days, lists that live on, repeating jobs with files, runs and limits,
// a question with several answers, the card of a website, and old beside new for a changed file.
//   node --import tsx --test tests/coworkers-lab/page-6.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, afterEach, before, test } from 'node:test'
import type { BrowserContext, Page } from '@playwright/test'
import { z } from 'zod'

import { beforeSending } from '../../lib/coworkers/before-mail'
import type { GoogleDoor } from '../../lib/coworkers/google'
import { defineAction } from '../../lib/coworkers/tools'
import { Office } from '../../lib/coworkers/office'
import { registerTools } from '../../lib/coworkers/tools-registers'
import { skip } from '../integration/coworkers/harness'
import { PageApp } from './page-app'

const office = new Office({ box: path.resolve('coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].map((p) => path.resolve(p, '*')) })
// The real lists: what a card says about them comes from the program itself.
const app = new PageApp(4391, '.next-suite-dev-page2', {}, (db) => registerTools({ db, office }))
const CARD = { site: 'tenders.example', address: 'https://tenders.example/offer', account: null, button: 'Submit offer', nth: 0, of: 1, method: 'POST', to: 'https://tenders.example/offer', values: { 'Name of the firm': 'Firm A', 'Price in rupees': '42,00,000' }, files: [{ field: 'Your offer', name: 'offer.pdf', bytes: 1200 }] }
const card = z.object({ site: z.string() }).passthrough()
app.more = [{ id: 'site', name: 'Websites', about: 'websites', actions: {
  send: defineAction({
    risk: 'S', describe: 'Press a button that sends.', args: z.strictObject({ page: z.string(), n: z.number(), name: z.string(), card: card.optional(), hidden: z.string().optional() }), summary: () => `Press "${CARD.button}" on ${CARD.site}: 2 values, 1 file`,
    prepare: async (a) => ({ ...a, card: CARD, hidden: 'only-for-the-program' }), run: async () => ({ result: { sent: true }, label: 'work', outsideText: false }),
  }),
} }]
before(async () => { if (!skip) await app.start() }, { timeout: 1_200_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (!skip) await app.stop() })

const go = async (page: Page, at: string): Promise<void> => { await page.goto(`${app.origin}/dashboard/coworkers${at}`, { timeout: 120_000 }) }
const come = async (id: string): Promise<{ page: Page; ctx: BrowserContext }> => { const who = await app.signIn(id); await app.call(who, 'post', 'welcome', {}); return who }
const knows = async (page: Page): Promise<void> => { await app.open(page); await page.getByRole('button', { name: /^What they know/ }).click(); await page.getByRole('heading', { name: 'What they know' }).waitFor() }

test('a note is written, changes, shows what was true on a day, and is forgotten after its places were shown', { skip, timeout: 400_000 }, async () => {
  const { page } = await come('asha')
  await knows(page)
  const write = async (name: string | null, text: string) => { if (name) { await page.getByRole('button', { name: 'Add a note' }).click(); await page.getByLabel('Name', { exact: true }).fill(name) } await page.getByLabel('Note', { exact: true }).fill(text); await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.getByLabel('Note', { exact: true }).waitFor({ state: 'detached' }); await page.getByText(text).first().waitFor() }
  await write('Letters', 'Sign my letters as Ar. A. Example')
  await page.getByRole('button', { name: 'More about Letters' }).click()
  await page.getByRole('button', { name: 'It has changed' }).click()
  await write(null, 'Sign my letters as A. Example, Architect')
  const more = page.getByRole('button', { name: 'More about Letters' })
  if (await more.count()) await more.click()
  await page.getByRole('button', { name: 'What it was before' }).click()
  await page.getByRole('list', { name: 'Letters before' }).getByText('Ar. A. Example').waitFor()
  await page.getByLabel('What was true on').fill(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10))
  await page.getByRole('status').getByText('A. Example, Architect').waitFor()
  await app.shot(page, '100-a-note', { at: page.getByLabel('What was true on') })
  await page.getByRole('button', { name: 'Forget Letters' }).click()
  const forget = page.getByRole('group', { name: 'Forget Letters' })
  await forget.getByRole('listitem').first().waitFor()
  await app.shot(page, '101-forget', { at: forget })
  await forget.getByRole('button', { name: 'Forget it' }).click()
  // It stands in three places. Each of them has to go.
  await page.waitForFunction(() => !document.body.innerText.includes('A. Example, Architect'))
  assert.equal((await app.t.q(`SELECT 1 FROM "CoworkerNote" WHERE "status" = 'kept'`)).length, 0)
  for (const fold of ['Say something when it comes up', 'How my drafts go out', 'Learn from older letters']) await page.getByText(fold, { exact: true }).click()
  await app.shot(page, '102-memory-rest', { at: page.getByText('Learn from older letters', { exact: true }) })
  const boss = await come('boss')
  await knows(boss.page)
  await boss.page.getByRole('group', { name: 'Whose notes' }).getByRole('button', { name: /^(The company|Our company|Company|Firm)/ }).click()
  await boss.page.getByText('About our company', { exact: true }).click()
  await app.shot(boss.page, '103-about-the-company')
  assert.deepEqual(app.problems, [])
})

test('a list that lives on: made, filled, searched, sorted, a row changed and closed, and what happened to it', { skip, timeout: 400_000 }, async () => {
  const { page } = await come('asha')
  await knows(page)
  await page.getByRole('button', { name: 'Lists', exact: true }).click()
  await page.getByRole('button', { name: 'New list' }).click()
  const form = page.getByRole('form', { name: 'New list' })
  await form.getByLabel('Name', { exact: true }).fill('Tenders 2027')
  await form.getByLabel('Name of column 1').fill('Tender')
  await form.getByLabel('Name of column 2').fill('Fee')
  await form.getByLabel('What is in column 2').selectOption('money')
  await form.getByRole('button', { name: 'Another column' }).click()
  await form.getByLabel('Name of column 3').fill('Closes')
  await form.getByLabel('What is in column 3').selectOption('date')
  await app.shot(page, '104-new-list')
  await form.getByRole('button', { name: 'Make it' }).click()
  const list = page.getByRole('region', { name: 'Tenders 2027' })
  await list.getByText('No rows yet.').waitFor()
  await app.shot(page, '104-empty-list')
  for (const [a, b, c] of [['School at the lake', '250000', '31-03-2027'], ['Hospital wing', '1,20,000', '12-02-2027'], ['Bus stand', '', '']] as const) {
    await list.getByRole('button', { name: 'New row' }).click()
    const row = list.getByRole('form', { name: 'New row' })
    await row.getByLabel('Tender').fill(a); await row.getByLabel('Fee').fill(b); await row.getByLabel('Closes').fill(c)
    await row.getByRole('button', { name: 'Save' }).click()
    await list.getByRole('cell', { name: a }).waitFor()
  }
  await list.getByRole('button', { name: 'Closes', exact: true }).click()
  await page.waitForFunction(() => /Hospital/.test(document.querySelector('tbody tr')?.textContent ?? ''))
  await app.shot(page, '105-a-list')
  await list.getByLabel('Search in this list').fill('school')
  await list.getByRole('cell', { name: 'Hospital wing' }).waitFor({ state: 'detached' })
  await list.getByRole('cell', { name: 'School at the lake' }).click()
  const row = list.getByRole('group', { name: 'Row 1' })
  await row.getByRole('button', { name: 'Change' }).click()
  await list.getByRole('form', { name: 'Row 1' }).getByLabel('Fee').fill('3,00,000')
  await list.getByRole('form', { name: 'Row 1' }).getByRole('button', { name: 'Save' }).click()
  await list.getByRole('form', { name: 'Row 1' }).waitFor({ state: 'detached' })
  await list.getByRole('cell', { name: '3,00,000' }).waitFor()
  await list.getByRole('cell', { name: '3,00,000' }).click()
  await row.getByText(/^Changed by/).waitFor()
  await app.shot(page, '106-a-row', { at: row })
  await row.getByRole('button', { name: 'Close this row' }).click()
  await list.getByText('Nothing fits.').waitFor()
  await list.getByRole('button', { name: 'All lists' }).click()
  await page.getByText('2 open, 1 closed').waitFor()
  await app.shot(page, '107-lists')

  const { data } = await app.call({ ctx: page.context() }, 'get', 'registers')
  const { id } = (data.registers as Array<{ id: string }>)[0]!
  const rows = Array.from({ length: 200 }, (_, i) => [`Tender ${i + 1}: ${['a school', 'a clinic with 30 beds', 'a bus stand', 'homes for 400 families by the river'][i % 4]}`, 50_000 + i * 12_500, `${String((i % 28) + 1).padStart(2, '0')}-0${(i % 9) + 1}-2027`])
  assert.equal((await app.call({ ctx: page.context() }, 'post', 'registers', { what: 'add', id, columns: ['Tender', 'Fee', 'Closes'], rows, press: 'two-hundred-rows' })).error, null)
  await go(page, `?register=${id}`)
  await list.getByText('202 rows').waitFor()
  await app.shot(page, '107-two-hundred-rows')
  // By keys alone: the button of a row is there, and it opens the same.
  await list.getByRole('button', { name: 'Open row 5', exact: true }).focus()
  await page.keyboard.press('Enter')
  await list.getByRole('group', { name: 'Row 5' }).getByText(/^Put in by/).waitFor()
  await app.shot(page, '107-row-between', { at: list.getByRole('group', { name: 'Row 5' }) })
  await list.getByRole('button', { name: 'Next' }).click()
  await list.getByText('2 of 5').waitFor()
  assert.deepEqual(app.problems, [])
})

test('one row of a list goes for good with all it ever held, and only after the question', { skip, timeout: 400_000 }, async () => {
  const who = await come('asha')
  const { page } = who
  const made = await app.call(who, 'post', 'registers', { what: 'make', name: 'Bills of the lake', columns: [{ name: 'Bill', kind: 'text', key: true }, { name: 'Amount', kind: 'money', key: false }], scope: 'me', projectId: null })
  assert.equal(made.error, null)
  const [{ id }] = await app.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerRegister" WHERE "name" = 'Bills of the lake'`) as [{ id: string }]
  assert.equal((await app.call(who, 'post', 'registers', { what: 'add', id, columns: ['Bill', 'Amount'], rows: [['B-1', 1200], ['B-2', 5000]], press: 'two-bills' })).error, null)
  await go(page, `?register=${id}`)
  const list = page.getByRole('region', { name: 'Bills of the lake' })
  await list.getByRole('cell', { name: 'B-2' }).click()
  const row = list.getByRole('group', { name: 'Row 2' })
  await row.getByRole('button', { name: 'Change' }).click()
  await list.getByRole('form', { name: 'Row 2' }).getByLabel('Amount').fill('6000')
  await list.getByRole('form', { name: 'Row 2' }).getByRole('button', { name: 'Save' }).click()
  await list.getByRole('cell', { name: '6,000' }).click()
  await row.getByText(/Before:/).waitFor()
  await row.getByRole('button', { name: 'Delete this row and its history' }).click()
  const sure = row.getByText('Delete this row and all that ever stood in it for good? It cannot be taken back.')
  await sure.waitFor()
  assert.equal((await app.t.q(`SELECT 1 FROM "CoworkerRegisterRow" WHERE "registerId" = $1`, id)).length, 2, 'nothing goes before the yes')
  await app.shot(page, '107-delete-a-row', { at: sure })
  await row.getByRole('button', { name: 'No', exact: true }).click()
  await sure.waitFor({ state: 'detached' })
  await row.getByRole('button', { name: 'Delete this row and its history' }).click()
  await row.getByRole('button', { name: 'Delete it', exact: true }).click()
  await list.getByRole('cell', { name: 'B-2' }).waitFor({ state: 'detached' })
  await list.getByText('1 row', { exact: false }).first().waitFor()
  assert.equal((await app.t.q(`SELECT 1 FROM "CoworkerRegisterRow" WHERE "registerId" = $1`, id)).length, 1)
  assert.deepEqual(app.problems, [])
})

test('a coworker begins a list for a project and changes rows of it: the cards say who reads it, and old beside new', { skip, timeout: 400_000 }, async () => {
  const COLUMNS = [{ name: 'Drawing', kind: 'text', key: true }, { name: 'Fee', kind: 'money', key: false }, { name: 'Sent', kind: 'date', key: false }]
  // Before the end it is asked to check once more, so its answer looks at all it was told and not only at the last line.
  app.play = ({ turn, all }) => (turn === 0 ? { use: [['registers.share', { name: 'Drawings of the lake', columns: COLUMNS, for: 'project', project: 'lake' }]] } : /made"?: ?true/.test(all) ? 'The list is there.' : `It is not there: ${all.slice(-900)}`)
  const { page } = await come('asha')
  // Documents keeps lists, but does not begin one for others to read. The head does.
  await app.begin(page, 'Begin a list of drawings for Lake House')
  const card = page.getByRole('region', { name: 'Needs your OK' })
  await card.getByText(/It is for the project "Lake House"\. These people can read it: Asha \(leads it\)/).waitFor()
  await card.getByText('Everybody with the project', { exact: true }).waitFor()
  await app.shot(page, '107-new-shared-list', { at: card })
  assert.equal((await app.t.q(`SELECT 1 FROM "CoworkerRegister" WHERE "name" = 'Drawings of the lake'`)).length, 0, 'nothing is there before the yes')
  await card.getByRole('button', { name: 'Do it' }).click()
  await page.getByLabel('Conversation').getByText('The list is there.').waitFor()
  const [{ id }] = await app.t.q<{ id: string }>(`SELECT "id" FROM "CoworkerRegister" WHERE "name" = 'Drawings of the lake'`) as [{ id: string }]
  assert.equal((await app.call({ ctx: page.context() }, 'post', 'registers', { what: 'add', id, columns: ['Drawing', 'Fee', 'Sent'], rows: [['A-101', 250000, '12-02-2027'], ['A-102', 90000, null]], press: 'two-drawings' })).error, null)

  app.play = ({ turn, all }) => (turn === 0 ? { use: [['registers.putshared', { register: id, how: 'both', columns: ['Drawing', 'Fee', 'Sent'], rows: [['A-101', 300000, null], ['A-103', 40000, '01-03-2027']], source: 'https://tenders.example/7' }]] } : /changed"?: ?1/.test(all) ? 'Both are in.' : `They are not in: ${all.slice(-900)}`)
  await app.begin(page, 'Put the new fees into the list', 'Documents')
  await card.getByText('It is the list "Drawings of the lake".').waitFor()
  await card.getByText('A-101: Fee: "2,50,000" becomes "3,00,000"').waitFor()
  await card.getByText('Everybody with the project Lake House will read these rows.').waitFor()
  assert.equal(await card.getByText('stand', { exact: true }).count(), 0)
  await app.shot(page, '107-changed-rows', { at: card })
  await card.getByRole('button', { name: 'Do it' }).click()
  await page.getByLabel('Conversation').getByText('Both are in.').waitFor()
  await go(page, `?register=${id}`)
  const list = page.getByRole('region', { name: 'Drawings of the lake' })
  await list.getByRole('cell', { name: '3,00,000' }).waitFor()
  await list.getByRole('cell', { name: '12-02-2027' }).waitFor()
  await list.getByRole('cell', { name: 'A-103' }).waitFor()
  assert.deepEqual(app.problems, [])
})

test('a second email to the same person in one job: the card says loudly what already went out', { skip, timeout: 400_000 }, async () => {
  // The real look before a card, with a mailbox that knows this address from before.
  const google = { mail: { me: async () => 'asha@forge.test', sent: async () => ({ messages: [{ to: 'meera@build.example', cc: '' }] }) }, contacts: { search: async () => ({ contacts: [{ name: 'Meera', email: 'meera@build.example' }] }) } } as unknown as GoogleDoor
  app.beforeMail = (a, c) => beforeSending(google, app.t.db, c, a, null)
  const letter = (text: string) => ({ to: ['meera@build.example'], cc: [], subject: 'Slab thickness', text, files: [] })
  app.play = ({ turn }) => (turn < 2 ? { use: [['mail.send', letter(turn === 0 ? 'Please send the slab thickness by Friday.' : 'Could you send us the thickness of the slab by Friday?')]] } : 'Both went out.')
  const { page } = await come('asha')
  await app.begin(page, 'Ask meera@build.example for the slab thickness', 'Email and calendar')
  const card = page.getByRole('region', { name: 'Needs your OK' })
  await card.getByText('Please send the slab thickness by Friday.').waitFor()
  assert.equal(await card.getByText(/This is one more/).count(), 0)
  await card.getByRole('button', { name: 'Add this device' }).click()
  await card.getByRole('button', { name: 'Send it' }).click()
  await card.getByText('Could you send us the thickness of the slab by Friday?').waitFor()
  await card.getByRole('alert', { name: 'Check this first' }).getByText(/^This job has already sent an email to meera@build\.example: "Slab thickness", .*This is one more\.$/).waitFor()
  await app.shot(page, '108-one-more-email', { at: card })
  await card.getByRole('button', { name: "Don't", exact: true }).click()
  await page.getByLabel('Conversation').getByText('Both went out.').waitFor()
  assert.equal(app.sent.length, 1)
  app.beforeMail = null
  assert.deepEqual(app.problems, [])
})

test('a repeating job with a file for every run and limits: saved, run, and its runs are listed', { skip, timeout: 400_000 }, async () => {
  app.play = () => 'Two bills are late.'
  const { page } = await come('asha')
  await go(page, '?watch=1')
  await page.getByRole('button', { name: /New repeating job/ }).click()
  await page.getByLabel('What should get done?').fill('Compare the bills with the list')
  await page.getByText('More choices').click()
  await page.getByLabel(/^Each run may cost at most/).fill('25')
  await page.getByLabel(/^Each run may work at most/).fill('10')
  await page.getByLabel('Add a file').setInputFiles({ name: 'bills.csv', mimeType: 'text/csv', buffer: Buffer.from('No,Rs\n1,200\n') })
  await page.getByText('bills.csv').waitFor()
  await app.shot(page, '108-repeat-with-files', { at: page.getByText('Files for every run') })
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('With each run: bills.csv').waitFor()
  await page.getByText(/Each run costs at most/).waitFor()
  await page.getByRole('button', { name: 'Run it once now' }).click()
  await page.getByLabel('Conversation').getByText('Two bills are late.').waitFor()
  await go(page, '?watch=1')
  await page.getByRole('button', { name: 'All runs' }).click()
  await page.getByRole('list', { name: 'All runs' }).getByRole('button').first().waitFor()
  await app.shot(page, '109-runs')
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Files', exact: true }).click()
  await page.getByRole('button', { name: 'Remove bills.csv' }).click()
  await page.getByText('With each run: bills.csv').waitFor({ state: 'detached' })
  assert.deepEqual(app.problems, [])
})

test('a question with several answers, then the card of a website, then old beside new for a changed file', { skip, timeout: 400_000 }, async () => {
  app.look = { fit: 'fits', why: '' }
  app.play = ({ turn }) => (turn === 0 ? { use: [['person.ask', { questions: [{ question: 'Which papers go along?', many: true, choices: ['The plan', 'The bill', 'The photos'] }], why: 'The site takes three files.' }]] } : turn === 1 ? { use: [['site.send', { page: 'p-77', n: 4, name: 'Submit offer' }]] } : 'The offer is in.')
  const who = await come('asha')
  const { page } = who
  await app.begin(page, 'Hand in our offer on the tender site', 'Browser')
  const question = page.getByRole('region', { name: 'Has a question' })
  await question.getByRole('button', { name: 'The plan' }).click()
  await question.getByRole('button', { name: 'The bill' }).click()
  assert.equal(await question.getByRole('button', { name: 'The plan', pressed: true }).count(), 1)
  await app.shot(page, '110-several-answers', { at: question })
  await question.getByRole('button', { name: 'Send this answer' }).click()
  const yes = page.getByRole('region', { name: 'Needs your OK' })
  await yes.getByText('We could not see which account is signed in').waitFor()
  for (const words of ['tenders.example', 'Submit offer', '42,00,000']) await yes.getByText(words, { exact: true }).first().waitFor()
  assert.doesNotMatch(await yes.innerText(), /p-77|only-for-the-program/)
  await app.shot(page, '111-website-card', { at: yes })
  await yes.getByRole('button', { name: /^Don.t/ }).click()
  await page.getByLabel('Conversation').getByText('The offer is in.').waitFor()

  app.play = ({ turn }) => (turn === 0 ? { use: [['web.search', { words: 'door' }]] } : 'The letter is changed.')
  await app.begin(page, 'Change the date in the letter')
  await page.getByLabel('Conversation').getByText('The letter is changed.').waitFor()
  await app.t.q(`ALTER TABLE "CoworkerAction" DISABLE TRIGGER USER`)
  await app.t.q(`UPDATE "CoworkerAction" SET "result" = $1::jsonb WHERE "tool" = 'web'`, JSON.stringify({ file: 'f1', name: 'Letter.docx', changed: [{ place: 'Page 1, date', was: '3 March 2027', now: '10 March 2027' }, { place: 'Page 2, table 1, row 3', was: '', now: '2,50,000' }], stillOpen: ['Place of signing'] }))
  await app.t.q(`ALTER TABLE "CoworkerAction" ENABLE TRIGGER USER`)
  await page.getByText('Searched the web').first().click()
  await page.getByRole('button', { name: /See what came back/ }).first().click()
  await page.getByRole('region', { name: 'What was changed' }).getByText('10 March 2027').waitFor()
  await page.getByText('Still empty: Place of signing').waitFor()
  await app.shot(page, '112-old-and-new', { at: page.getByText('Still empty: Place of signing') })

  await page.getByRole('button', { name: 'More for this talk' }).click()
  await page.getByRole('button', { name: 'Go on when something comes' }).click()
  await app.shot(page, '113-go-on-when')
  assert.deepEqual(app.problems, [])
})

test('nothing on these pages is too faint to read', { skip }, () => { assert.deepEqual([...new Set(app.faint)], []) })
