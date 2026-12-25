// K: settings, for everyone and for admins. L: tools a company adds itself.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import type { Page } from '@playwright/test'

import { field, type Scene, type Stage } from './walker'

const open = async (s: Stage, name: string, page = s.page): Promise<void> => {
  await s.open(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('group', { name: /^(?:Which settings|For admins)$/ }).getByRole('button', { name, exact: true }).click()
}
const lines = (page: Page): Promise<number> => page.locator('summary').filter({ hasText: 'Why?' }).count()
const sums = (round: number): Array<[string, unknown]> => Array.from({ length: 6 }, (_, i) => ['math.sum', { sums: [`${round * 6 + i} * 7`] }])

const CARE = 'Stop, keep, help'
/** A big press asks once more, right where it stands. */
const surely = async (s: Stage, name: string, yes: string): Promise<void> => { await s.button(name).click(); await s.button(yes, s.page.getByRole('group', { name, exact: true })).click() }
const stopOne = async (s: Stage, coworker: string): Promise<void> => { await field(s.page, 'What').selectOption({ label: 'One coworker' }); await field(s.page, 'Which').selectOption({ label: coworker }); await surely(s, 'Stop it', 'Stop it now') }

export const SETTINGS: Scene = {
  id: 'K', title: 'Settings', who: 'boss', needs: 'Settings.tsx',
  plays: (key) => {
    const f = `w-${key.toLowerCase()}`
    return [
      { key: 'Kauri One', answer: (a) => (a.did('math.sum') < 54 ? { use: sums(a.did('math.sum') / 6) } : a.did('tasks.create') === 0 ? { use: [['tasks.create', { project: { id: `${f}-lake`, name: 'Lake House' }, title: 'Count the Kauri doors', description: '', person: null, due: null, priority: 'MEDIUM' }]] } : 'All is counted.') },
      { key: 'Kauri Two', answer: async (a) => { await a.held('k-note'); return 'Here is the note.' } },
      { key: 'Kauri Three', answer: async (a) => { await a.held('k-never'); return 'Too late.' } },
      { key: 'Kauri Four', answer: (a) => (a.did('chats.send') === 0 ? { use: [['chats.send', { to: { kind: 'person', id: `${f}-ravi`, name: 'Ravi' }, text: 'The Kauri gate is open.' }]] } : 'It went out.') },
    ]
  },
  before: async (s) => {
    await s.begin('Count the doors of Kauri One', 'Projects')
    await s.button('Do it', s.part('Needs your OK')).click({ timeout: 120_000 })
    await s.talk.getByText('All is counted.').waitFor()
  },
  lines: [
    { n: 'K1', way: 'The list at the left, "Settings"', act: 'Choose how often they may call for you', must: 'It is kept', fresh: true, go: async (s) => {
      await open(s, 'Notices')
      for (const [name, kept] of [['Only when I am needed', 'needed'], ['Nothing', 'none'], ['Everything', 'all']] as const) {
        const b = s.page.getByRole('button', { name: new RegExp(`^${name}`) })
        await b.click()
        await s.until(`${name} is chosen`, async () => (await b.getAttribute('aria-pressed')) === 'true')
        assert.equal((await s.q<{ notices: string }>(`SELECT "notices" FROM "CoworkerPerson" WHERE "organizationId" = $1 AND "userId" = $2`, s.firm, s.me))[0]?.notices, kept)
      }
    } },
    { n: 'K2', way: 'Settings, "Notices", when the browser says no', act: 'Turn on "Also a note on this PC"', must: 'It says how to allow it, and stays off', fresh: true, go: async (s) => {
      await open(s, 'Notices')
      await s.page.evaluate('window.noteRefused = true')
      const w = s.page.getByRole('switch', { name: /Also a note on this PC/ })
      await w.click()
      await s.page.getByText('Your browser does not allow notes from Forge.').waitFor()
      assert.equal(await w.isChecked(), false)
    } },
    { n: 'K3', way: 'Settings, "Notices"', act: 'Turn on "Also a note on this PC", start a job, look elsewhere', must: 'A note says that it is finished, without a word about the job', fresh: true, go: async (s) => {
      await open(s, 'Notices')
      const w = s.page.getByRole('switch', { name: /Also a note on this PC/ })
      await w.click()
      await s.until('it is on', () => w.isChecked())
      await s.button('New job').click()
      await s.box.fill('Write a note on Kauri Two')
      await s.button('Send message').click()
      await s.talk.getByText('Write a note on Kauri Two').first().waitFor()
      await s.page.waitForTimeout(4000)
      await s.page.evaluate('window.away = true')
      s.app.model.release('k-note')
      await s.until('the note came', async () => ((await s.page.evaluate('window.notes')) as string[]).length > 0)
      const [note] = await s.page.evaluate('window.notes') as string[]
      assert.match(note!, /is finished \| Open Forge to see it\./)
      assert.ok(!note!.includes('Kauri'))
    } },
    { n: 'K4', way: 'Settings, "Usage"', act: 'Read it', must: 'My jobs, words and cost of this month, counted from what happened', fresh: true, go: async (s) => { await open(s, 'Usage'); await s.page.locator('dl').getByText('Jobs').waitFor(); await s.page.getByText(/^Inside RIG · asked \d+ times/).first().waitFor(); await s.page.getByText('The whole company').waitFor() } },
    { n: 'K5', way: 'Settings, "Record"', act: 'Open a line, then "Open it"', must: 'What was done, why, who said yes; then that talk', fresh: true, go: async (s) => {
      await open(s, 'Record')
      await s.page.locator('summary').filter({ hasText: 'Count the Kauri doors' }).first().click()
      await s.page.getByText(/said yes\./).first().waitFor()
      await s.button('Open it').first().click()
      await s.talk.getByText('All is counted.').waitFor()
    } },
    { n: 'K6', way: 'Settings, "Record"', act: 'Press "Also what was only read", then "Show older"', must: 'Reading shows too, and the lines from before', fresh: true, go: async (s) => {
      await open(s, 'Record')
      await s.until('there are lines', async () => (await lines(s.page)) > 0)
      const few = await lines(s.page)
      await s.button('Also what was only read').click()
      await s.until('there are more lines', async () => (await lines(s.page)) > few)
      const page = await lines(s.page)
      await s.button('Show older').click()
      await s.until('the older ones came', async () => (await lines(s.page)) > page)
    } },
    { n: 'K7', way: 'Settings, "Record"', act: 'Choose "Blocked", then "Nobody was watching"', must: 'Only such lines are left', fresh: true, go: async (s) => {
      await open(s, 'Record')
      await s.until('there are lines', async () => (await lines(s.page)) > 0)
      await s.page.getByLabel('What became of it').selectOption('blocked')
      await s.page.getByText('Nothing here.').waitFor()
      await s.page.getByLabel('What became of it').selectOption('done')
      await s.until('there are lines again', async () => (await lines(s.page)) > 0)
      await s.button('Nobody was watching').click()
      await s.page.getByText('Nothing here.').waitFor()
    } },
    { n: 'K8', way: 'Settings, "Record"', act: 'Press "Download as a table"', must: 'A table with the same lines', fresh: true, go: async (s) => {
      await open(s, 'Record')
      const [d] = await Promise.all([s.page.waitForEvent('download'), s.button('Download as a table').click()])
      assert.match(readFileSync(await d.path(), 'utf8'), /Count the Kauri doors/)
    } },
    { n: 'K9', way: 'Settings, "Record", as an admin', act: 'Press "Whole company", then "Check the record"', must: 'What everyone’s coworkers did, without the words of others; and that nothing was changed', fresh: true, go: async (s) => {
      await open(s, 'Record')
      await s.button('Whole company').click()
      await s.page.getByText(/The words of their jobs stay with them\./).waitFor()
      await s.button('Check the record').click()
      await s.page.getByText(/entries fit together\. Nothing was changed or taken out\./).waitFor()
    } },
    { n: 'K10', needs: 'Fill.tsx', way: 'Settings, "Record", as an admin', act: 'Press "What fills the model"', must: 'How much room rules, tools, notes, talk and results take', fresh: true, go: async (s) => { await open(s, 'Record'); await s.button('What fills the model').click(); const p = s.part('What fills the model'); for (const w of ['Rules', 'Tools', 'What is remembered', 'The talk', 'Results']) await p.getByText(w, { exact: false }).first().waitFor() } },
    { n: 'K11', way: 'Settings, "Stop, keep, help"', act: 'Press "Stop all my jobs" and say yes', must: 'All my jobs are stopped', fresh: true, go: async (s) => {
      await s.begin('Wait at Kauri Three')
      await s.until('it runs', async () => (await s.job('Kauri Three')).status === 'working')
      await open(s, CARE)
      await surely(s, 'Stop all my jobs', 'Stop them')
      await s.page.getByText(/^It is stopped\. 1 job was ended\.$/).waitFor()
      assert.equal((await s.job('Kauri Three')).status, 'stopped')
    } },
    { n: 'K12', way: 'Settings, "Rules", on a new device', act: 'Press "Add this device first"', must: 'After the fingerprint a rule can be made', fresh: true, go: async (s) => { await open(s, 'Rules'); await s.button('Add this device first').click(); await s.button('Use this rule').waitFor() } },
    { n: 'K13', way: 'Settings, "Rules"', act: 'Choose a thing, for whom and who must say yes; press "Use this rule"', must: 'It says first what this would have done before; then the rule stands there', fresh: true, go: async (s) => {
      await open(s, 'Rules')
      await s.page.getByLabel('When a coworker wants to').selectOption('chats.send')
      await field(s.page, 'For').selectOption({ label: 'Asha' })
      await s.page.getByLabel('Who must say yes').selectOption({ label: 'Boss' })
      await s.page.getByText(/nothing to compare with|it would have asked/).waitFor()
      await s.button('Use this rule').click()
      await s.page.getByText('Boss must say yes').waitFor()
    } },
    { n: 'K14', way: 'The list at the left, "Needs you", as the one who must say yes', act: 'Read the card of a colleague and press "Send it"', must: 'Only then it is sent, in the name of the colleague', fresh: true, go: async (s) => {
      const asha = await s.as('asha')
      await s.begin('Tell Ravi about the gate of Kauri Four', 'Projects', asha)
      await s.open()
      await s.button(/^Needs you/).click()
      const card = s.part('What needs you')
      await card.getByText('The Kauri gate is open.').waitFor()
      await s.button('Send it', card).click()
      await asha.getByLabel('Conversation', { exact: true }).getByText('It went out.').waitFor()
      assert.equal((await s.q(`SELECT 1 AS x FROM "ChatMessage" WHERE "senderId" = $1 AND "content" = 'The Kauri gate is open.'`, s.id('asha'))).length, 1)
    } },
    { n: 'K15', way: 'Settings, "Rules"', act: 'Press "End this rule"', must: 'The rule is gone', fresh: true, go: async (s) => { await open(s, 'Rules'); await s.button('End this rule').click(); await s.page.getByText('Boss must say yes').waitFor({ state: 'detached' }) } },
    { n: 'K16', way: 'Settings, "Stop, keep, help", as an admin', act: 'Choose one coworker, press "Stop it" and say yes', must: 'Everyone sees that it is stopped', fresh: true, go: async (s) => {
      await open(s, CARE)
      await stopOne(s, 'Research')
      await s.page.getByRole('list', { name: 'Stopped now' }).getByText('Research').waitFor()
      const asha = await s.as('asha')
      await s.open(asha)
      await asha.getByText('Stopped for now: Research.').waitFor()
    } },
    { n: 'K17', way: 'Settings, "Stop, keep, help", as an admin', act: 'Press "Stop all coworkers" and say yes', must: 'Nothing runs for anyone, and each page says who did it', fresh: true, go: async (s) => {
      await open(s, CARE)
      await surely(s, 'Stop all coworkers', 'Stop everything')
      await s.until('two things are stopped', async () => (await s.button('Let it work again').count()) === 2)
      const asha = await s.as('asha')
      await s.open(asha)
      await asha.getByText('All coworkers are stopped.').waitFor()
    } },
    { n: 'K18', way: 'Settings, "Stop, keep, help", as an admin', act: 'Press "Let it work again" at each', must: 'After the fingerprint they work again', fresh: true, go: async (s) => {
      await open(s, CARE)
      for (let left = 2; left > 0; left--) { await s.until(`${left} are stopped`, async () => (await s.button('Let it work again').count()) === left); await s.button('Let it work again').first().click() }
      await s.until('nothing is stopped', async () => (await s.button('Let it work again').count()) === 0)
      await s.page.getByText('It works again. Jobs that were ended stay ended.').waitFor()
    } },
    { n: 'K19', way: 'Settings, as somebody who is no admin', act: 'Look at what is there', must: 'No tools, no rules, no switch for the whole company', fresh: true, go: async (s) => {
      const asha = await s.as('asha')
      await open(s, CARE, asha)
      await asha.getByRole('button', { name: 'Stop all my jobs' }).waitFor()
      for (const name of ['Tools', 'Rules', 'Stop all coworkers']) assert.equal(await asha.getByRole('button', { name, exact: true }).count(), 0, name)
    } },
    { n: 'K20', way: 'Settings, "Stop, keep, help", on a device that is not known', act: 'Press "Let it work again"', must: 'The device is added on the way, and after the fingerprint the stop is lifted', fresh: true, go: async (s) => {
      await open(s, CARE)
      await stopOne(s, 'Files')
      await s.button('Let it work again').waitFor()
      await s.q(`DELETE FROM "CoworkerPasskey" WHERE "organizationId" = $1 AND "userId" = $2`, s.firm, s.me)
      await open(s, CARE)
      await s.button('Let it work again').click()
      await s.until('nothing is stopped', async () => (await s.button('Let it work again').count()) === 0)
      await s.page.getByText('It works again. Jobs that were ended stay ended.').waitFor()
    } },
  ],
}

const tools = async (s: Stage): Promise<void> => {
  if (s.has('Settings.tsx')) return open(s, 'Tools')
  await s.open()
  await s.button('Tools').click()
}
const tool = (s: Stage, name: string) => s.page.getByRole('listitem').filter({ has: s.page.getByRole('heading', { name, exact: true }) })
interface Added { status: string; actions: Array<{ name: string; on: boolean; risk: string; method?: string; describe: string }>; settings: Record<string, string>; secret: string | null }
const added = async (s: Stage, name: string): Promise<Added | undefined> => (await s.q<Added>(`SELECT * FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "name" = $2`, s.firm, name))[0]
/** What a tool server says about itself. The real one is asked by the worker; here it is put in, because there is none. */
const says = (s: Stage, name: string, describe: string, status: 'review' | 'changed'): Promise<unknown> => s.q(`UPDATE "CoworkerPlugin" SET "status" = $3, "statusReason" = NULL, "seen" = $4::jsonb WHERE "organizationId" = $1 AND "name" = $2`, s.firm, name, status,
  JSON.stringify([{ name: 'find_price', describe, schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false }, risk: 'S', on: false }, { name: 'drop_all', describe: 'Deletes the list.', schema: { type: 'object', properties: {}, additionalProperties: false }, risk: 'X', on: false }]))

export const TOOLS: Scene = {
  id: 'L', title: 'Tools a company adds itself', who: 'boss',
  lines: [
    { n: 'L1', way: 'Tools (admins)', act: 'Press "Add a tool", then "Cancel"', must: 'Nothing is added', fresh: true, go: async (s) => { await tools(s); await s.page.getByText('No tools added yet.').waitFor(); await s.button('Add a tool').click(); await s.button('Cancel').click(); await s.page.getByText('No tools added yet.').waitFor() } },
    { n: 'L2', way: 'Tools, "Add a tool", a web service', act: 'Fill in the form with a key and press "Add"', must: 'It is on; its key is locked and never shown', fresh: true, go: async (s) => {
      await tools(s)
      await s.button('Add a tool').click()
      const p = s.page
      await field(p, 'Kind').selectOption('service')
      await field(p, 'Name').fill('Material prices')
      await field(p, 'Address').fill('https://prices.example')
      await p.getByLabel('What to call this action').fill('order sample')
      await field(p, 'What it does').fill('Orders a sample of a material')
      await field(p, 'Way').selectOption('POST')
      await field(p, 'Path').fill('/samples')
      await p.getByLabel('What it needs').fill('name, city?')
      assert.equal(await p.getByLabel('How careful').inputValue(), 'S', 'something that writes is never "only looks"')
      await p.getByLabel('How careful').selectOption('X')
      await p.getByLabel(/^Key/).fill('pretend-key-4821')
      await p.getByLabel('Header the key goes in').fill('x-key')
      await s.button('Add').click()
      await tool(s, 'Material prices').getByText(/^On ·/).waitFor()
      const t = (await added(s, 'Material prices'))!
      assert.deepEqual([t.actions[0]!.name, t.actions[0]!.risk, t.actions[0]!.method, t.secret?.includes('4821')], ['order_sample', 'X', 'POST', false])
      assert.ok(!(await p.locator('body').innerText()).includes('4821'))
    } },
    { n: 'L3', way: 'Tools, an added tool', act: 'Turn it off and on again', must: 'Off means no coworker can use it', fresh: true, go: async (s) => {
      await tools(s)
      const w = s.page.getByRole('switch', { name: 'Material prices on' })
      await w.click()
      await tool(s, 'Material prices').getByText(/^Off ·/).waitFor()
      assert.equal((await added(s, 'Material prices'))!.status, 'off')
      await w.click()
      await tool(s, 'Material prices').getByText(/^On ·/).waitFor()
    } },
    { n: 'L4', way: 'Tools, "Add a tool", a tool server', act: 'Give a name and an address that does not answer, press "Add", then "Look again"', must: 'It says that it did not answer, and nothing is on', fresh: true, go: async (s) => {
      await tools(s)
      await s.button('Add a tool').click()
      await field(s.page, 'Kind').selectOption('mcp')
      await field(s.page, 'Name').fill('Price server')
      await field(s.page, 'Address').fill('https://prices.invalid/mcp')
      await s.button('Add').click()
      const t = tool(s, 'Price server')
      await t.getByText('It did not answer. Check the address.').waitFor({ timeout: 90_000 })
      await s.button('Look again', t).click()
      await t.getByText('It did not answer. Check the address.').waitFor({ timeout: 90_000 })
      assert.notEqual((await added(s, 'Price server'))!.status, 'on')
    } },
    { n: 'L5', way: 'Tools, a tool server that told what it can do', act: 'Turn on one thing, say how careful, press "Accept and turn on"', must: 'Only that one thing can be used', fresh: true, go: async (s) => {
      await says(s, 'Price server', 'Gives the price.', 'review')
      await tools(s)
      const t = tool(s, 'Price server')
      await t.getByRole('switch', { name: 'find_price' }).click()
      await t.getByLabel('How careful with find_price').selectOption('R')
      await s.button('Accept and turn on', t).click()
      await t.getByText(/^On ·/).waitFor()
      assert.deepEqual((await added(s, 'Price server'))!.actions.filter((a) => a.on).map((a) => [a.name, a.risk]), [['find_price', 'R']])
      await t.locator('summary').filter({ hasText: 'What it can do' }).click()
      await t.getByText('Gives the price.').waitFor()
    } },
    { n: 'L6', way: 'Tools, a tool server whose words changed', act: 'Compare, accept, then "Go back to the last version"', must: 'Old and new words stand side by side; after going back the old ones count', fresh: true, go: async (s) => {
      await says(s, 'Price server', 'Gives the price and the maker.', 'changed')
      await tools(s)
      const t = tool(s, 'Price server')
      await t.getByText('Paused: it changed').waitFor()
      await t.getByText('Before it said:').waitFor()
      await s.button('Accept and turn on', t).click()
      await t.getByText(/^On ·/).waitFor()
      await s.button('Go back to the last version', t).click()
      await s.until('the old words count', async () => (await added(s, 'Price server'))!.actions[0]!.describe === 'Gives the price.')
    } },
    { n: 'L7', way: 'Tools, "Add a tool", a social media account', act: 'Choose where, give the number and the key, press "Add"', must: 'It is added for that account', fresh: true, go: async (s) => {
      await tools(s)
      await s.button('Add a tool').click()
      await field(s.page, 'Kind').selectOption('social')
      await field(s.page, 'Name').fill('Our page')
      await field(s.page, 'Where').selectOption('instagram')
      await s.page.getByLabel('Account number').fill('1234567')
      await field(s.page, 'Key').fill('pretend-key-7777')
      await s.button('Add').click()
      await tool(s, 'Our page').waitFor()
      assert.match(JSON.stringify((await added(s, 'Our page'))!.settings), /instagram.*1234567|1234567.*instagram/)
    } },
    { n: 'L8', way: 'Tools, an added tool', act: 'Press "Remove" and say yes', must: 'It is gone', fresh: true, go: async (s) => { await tools(s); s.sure(); await s.button('Remove', tool(s, 'Our page')).click(); await tool(s, 'Our page').waitFor({ state: 'detached' }) } },
    { n: 'L9', way: 'The list at the left, as somebody who is no admin', act: 'Look for the tools', must: 'They are not there', fresh: true, go: async (s) => {
      const asha = await s.as('asha')
      await s.open(asha)
      if (s.has('Settings.tsx')) await asha.getByRole('button', { name: 'Settings', exact: true }).click()
      assert.equal(await asha.getByRole('button', { name: 'Tools', exact: true }).count(), 0)
    } },
  ],
}
