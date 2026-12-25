// G: what coworkers remember and know. H: skills, written, brought in, shown on the computer, and used.
import assert from 'node:assert/strict'

import type { Locator, Page } from '@playwright/test'

import { keepShown } from '../../../lib/coworkers/shown'
import { field, type Scene, type Stage } from './walker'

const row = (page: Page, name: string): Locator => page.locator('li,article').filter({ has: page.getByRole('heading', { name, exact: true }) }).last()
const view = async (s: Stage, name: string, page = s.page): Promise<void> => { await s.open(page); await page.getByRole('button', { name: new RegExp(`^${name}`) }).first().click(); await page.getByRole('heading', { name, exact: true }).waitFor() }
const tab = (page: Page, name: string): Promise<void> => page.getByRole('group', { name: 'Whose notes' }).getByRole('button', { name: new RegExp(`^${name}`) }).click()
const note = (s: Stage, id: string, scope: 'me' | 'firm', kind: 'fact' | 'skill', topic: string, text: string, status: 'kept' | 'proposed'): Promise<unknown> => s.q(
  `INSERT INTO "CoworkerNote" ("id","organizationId","userId","kind","scope","topic","text","useWhen","status","createdAt","changedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now(),now())`, s.id(id), s.firm, s.me, kind, scope, topic, text, kind === 'skill' ? 'A visit to the site is over' : null, status)
/** Every state in which something of this name is still stored. */
const states = async (s: Stage, topic: string): Promise<string> => (await s.q<{ status: string }>(`SELECT "status" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "topic" = $2 ORDER BY "status"`, s.firm, topic)).map((n) => n.status).join(', ')
const kept = async (s: Stage, topic: string): Promise<string | null> => (await s.q<{ text: string }>(`SELECT "text" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "topic" = $2 AND "status" = 'kept'`, s.firm, topic))[0]?.text ?? null

/** The rest of what can be done with a note opens on a press. */
const more = async (s: Stage, name: string): Promise<Locator> => { await s.button(`More about ${name}`, row(s.page, name)).click(); return row(s.page, name) }
/** The notes of the company, with the list really there: "Office hours" always stands in it. */
const company = async (s: Stage, page = s.page): Promise<void> => { await view(s, 'What they know', page); await tab(page, 'Company'); await row(page, 'Office hours').getByText('Nine to six').waitFor() }

export const KNOW: Scene = {
  id: 'G', title: 'What they know', who: 'asha',
  before: async (s) => {
    await note(s, 'p1', 'me', 'fact', 'Mail style', 'Short and friendly', 'proposed')
    await note(s, 'p2', 'me', 'fact', 'Wrong guess', 'Likes long mails', 'proposed')
    await note(s, 'p3', 'firm', 'fact', 'Letter font', 'Arial 11', 'proposed')
    await note(s, 'p4', 'firm', 'fact', 'Paper size', 'Always A3', 'proposed')
    await note(s, 'p5', 'firm', 'fact', 'Office hours', 'Nine to six', 'kept')
  },
  lines: [
    { n: 'G1', way: 'The list at the left, "What they know"', act: 'Open it', must: 'What coworkers remember about me, and who can see it', fresh: true, go: async (s) => { await view(s, 'What they know'); await s.page.getByText('Only you can see this. Coworkers use it in your jobs.').waitFor() } },
    { n: 'G2', way: 'What they know, a note a coworker suggests', act: 'Press "Keep it"', must: 'It is kept', go: async (s) => { await s.button('Keep it', row(s.page, 'Mail style')).click(); await s.button('Forget Mail style', row(s.page, 'Mail style')).waitFor(); assert.equal(await s.button('Keep it', row(s.page, 'Mail style')).count(), 0); assert.equal(await kept(s, 'Mail style'), 'Short and friendly') } },
    { n: 'G3', way: 'What they know, a note a coworker suggests', act: 'Press "No, thanks"', must: 'It is gone and no coworker ever reads it', go: async (s) => { await s.button('No, thanks', row(s.page, 'Wrong guess')).click(); await row(s.page, 'Wrong guess').waitFor({ state: 'detached' }); assert.equal(await states(s, 'Wrong guess'), '') } },
    { n: 'G4', way: 'What they know, "Add a note"', act: 'Press "Cancel" first, then write one and save it', must: 'Only the saved one is there', go: async (s) => {
      await s.button('Add a note').click()
      await field(s.page, 'Name').fill('Not this')
      await s.button('Cancel').click()
      await s.button('Add a note').click()
      await field(s.page, 'Name').fill('Letters')
      await field(s.page, 'Note').fill('Sign as A. Sharma')
      await s.button('Save').click()
      await row(s.page, 'Letters').getByText('Sign as A. Sharma').waitFor()
      assert.deepEqual([await kept(s, 'Not this'), await kept(s, 'Letters')], [null, 'Sign as A. Sharma'])
    } },
    { n: 'G5', way: 'What they know, a note, "More"', act: 'Press "Correct it", write it anew, save', must: 'The new words stand there', go: async (s) => {
      await s.button('Correct it', await more(s, 'Letters')).click()
      await field(s.page, 'Note').fill('Sign as Asha S.')
      await s.button('Save').click()
      await row(s.page, 'Letters').getByText('Sign as Asha S.').waitFor()
      assert.equal(await kept(s, 'Letters'), 'Sign as Asha S.')
    } },
    { n: 'G6', way: 'What they know, a changed note, "More"', act: 'Press "Undo last change"', must: 'The old words are back', go: async (s) => { await s.button('Undo last change', await more(s, 'Letters')).click(); await row(s.page, 'Letters').getByText('Sign as A. Sharma').waitFor(); assert.equal(await kept(s, 'Letters'), 'Sign as A. Sharma') } },
    { n: 'G7', way: 'What they know, a note', act: 'Press "Forget", first "Keep it", then "Forget it"', must: 'With "Keep it" it stays, with "Forget it" it is gone for good', go: async (s) => {
      await s.button('Forget Letters', row(s.page, 'Letters')).click()
      const ask = s.page.getByRole('group', { name: 'Forget Letters' })
      await s.button('Keep it', ask).click()
      await ask.waitFor({ state: 'detached' })
      assert.equal(await kept(s, 'Letters'), 'Sign as A. Sharma')
      await s.button('Forget Letters', row(s.page, 'Letters')).click()
      await s.button('Forget it', ask).click()
      await row(s.page, 'Letters').waitFor({ state: 'detached' })
      assert.equal(await states(s, 'Letters'), '')
    } },
    { n: 'G8', way: 'What they know, the switch', act: 'Turn remembering off', must: 'It stays off after the page is opened again', fresh: true, go: async (s) => {
      await view(s, 'What they know')
      const w = s.page.getByRole('switch', { name: 'Let coworkers remember things about me' })
      await w.click()
      await s.until('it is off', async () => !(await w.isChecked()))
      await view(s, 'What they know')
      assert.equal(await w.isChecked(), false)
    } },
    { n: 'G9', way: 'What they know, "Projects"', act: 'Add a note for a project', must: 'It stands under that project, for everyone on it', fresh: true, go: async (s) => {
      await view(s, 'What they know')
      await tab(s.page, 'Projects')
      await s.button('Add a note').click()
      await field(s.page, 'Project').selectOption({ label: 'Lake House' })
      await field(s.page, 'Name').fill('Gate code')
      await field(s.page, 'Note').fill('Ask at the east gate')
      await s.button('Save').click()
      await row(s.page, 'Gate code').getByText(/Lake House/).waitFor()
      const boss = await s.as('boss')
      await view(s, 'What they know', boss)
      await tab(boss, 'Projects')
      await row(boss, 'Gate code').waitFor()
    } },
    { n: 'G10', way: 'What they know, "Company"', act: 'Press "Share it", as somebody who is no admin, then go back to "About me"', must: 'What a coworker suggests is only seen by its person until they share it, then an admin decides', fresh: true, go: async (s) => {
      const boss = await s.as('boss')
      await company(s, boss)
      assert.equal(await row(boss, 'Letter font').count(), 0, 'the admin does not see it before it is shared')
      await company(s)
      const mine = row(s.page, 'Letter font')
      await mine.getByText('Only you see this. Share it with the company?').waitFor()
      await s.button('Share it', mine).click()
      await s.button('Take it back', mine).waitFor()
      await mine.getByText('An admin decides.', { exact: true }).waitFor()
      assert.equal(await mine.getByText('Only you see this.').count(), 0)
      assert.equal(await s.button('Keep it').count(), 0)
      assert.equal(await s.button('Add a note').count(), 0)
      await company(s, boss)
      await s.button('Keep it', row(boss, 'Letter font')).waitFor()
      assert.equal(await row(boss, 'Paper size').count(), 0, 'sharing one shows no other')
      assert.equal(await kept(s, 'Letter font'), null)
      await tab(s.page, 'About me')
      await s.page.getByText('Only you can see this.').waitFor()
    } },
    { n: 'G11', way: 'What they know, "Company", as an admin', act: 'Press "Keep it" on one that somebody shared', must: 'The company has it now', fresh: true, go: async (s) => {
      await company(s)
      await s.button('Share it', row(s.page, 'Paper size')).click()
      await s.button('Take it back', row(s.page, 'Paper size')).waitFor()
      const boss = await s.as('boss')
      await company(s, boss)
      await s.button('Keep it', row(boss, 'Paper size')).click()
      await s.button('Forget Paper size', row(boss, 'Paper size')).waitFor()
      assert.equal(await kept(s, 'Paper size'), 'Always A3')
    } },
  ],
}

export const SKILLS: Scene = {
  id: 'H', title: 'Skills', who: 'asha',
  before: async (s) => {
    await note(s, 'k1', 'me', 'skill', 'Site notes', '1. Write down who was there.', 'kept')
    await note(s, 'k2', 'me', 'skill', 'Site notes', '1. Write down who was there.\n2. Add the weather.', 'proposed')
    await note(s, 'k3', 'me', 'skill', 'Not mine', '1. Do nothing.', 'proposed')
    await note(s, 'k4', 'firm', 'skill', 'Door survey', '1. Measure every door twice.', 'kept')
    const steps = [{ how: 'open' as const, what: '', where: 'portal.example' }, { how: 'press' as const, what: 'Pay now', where: 'Fees' }, { how: 'fill' as const, what: 'Owner', where: 'Form 2' }]
    await keepShown(s.q, { orgId: s.firm, userId: s.me, computerId: s.id('pc') }, { place: 'portal.example', steps }, new Date())
    await keepShown(s.q, { orgId: s.firm, userId: s.me, computerId: s.id('pc') }, { place: 'other.example', steps }, new Date())
  },
  plays: () => [
    { key: 'portal.example', answer: (a) => (a.all.includes('Pay now') ? 'I also saw what you took out.' : a.all.includes('Owner') ? 'I have read what you showed.' : 'I saw nothing.') },
    { key: 'Holly Lane', answer: (a) => (/Site notes/.test(a.all) ? 'I follow your way of working.' : 'Done without a skill.') },
  ],
  lines: [
    { n: 'H1', way: 'The list at the left, "Skills"', act: 'Open it and press "How it works"', must: 'Forge’s own, mine and the company’s, each with its steps', fresh: true, go: async (s) => {
      await view(s, 'Skills')
      for (const [name, step] of [['Late-task follow-up', /1\. /], ['Site notes', /1\. Write down who was there\./], ['Door survey', /1\. Measure every door twice\./]] as const) {
        const r = row(s.page, name)
        assert.equal(await r.getByText(step).count(), 0, `${name} is not open yet`)
        await s.button(`How ${name} works`, r).click()
        await r.getByText(step).first().waitFor()
      }
    } },
    { n: 'H2', way: 'Skills, one a coworker wrote down', act: 'Look at the lines that change, press "Use it", then "Use it anyway"', must: 'The new steps count from now on', go: async (s) => {
      const r = s.page.locator('article').filter({ has: s.page.getByRole('heading', { name: 'Site notes' }) })
      await r.getByRole('list', { name: 'What changes' }).getByText('2. Add the weather.').waitFor()
      await s.button('Use it', r).click()
      await r.getByText('It was not tried yet.').waitFor()
      assert.equal(await kept(s, 'Site notes'), '1. Write down who was there.', 'nothing counts before the second press')
      await s.button('Use it anyway', r).click()
      await s.until('it is kept', async () => (await kept(s, 'Site notes'))?.includes('weather') === true)
    } },
    { n: 'H3', way: 'Skills, one a coworker wrote down', act: 'Press "Throw away"', must: 'It is gone', go: async (s) => { await s.button('Throw away', row(s.page, 'Not mine')).click(); await row(s.page, 'Not mine').waitFor({ state: 'detached' }); assert.equal(await kept(s, 'Not mine'), null) } },
    { n: 'H4', way: 'Skills, "Write a skill"', act: 'Press "Cancel" first, then write one, share it with the company, save', must: 'It waits for an admin', go: async (s) => {
      await s.button('Write a skill').click()
      await s.button('Cancel').click()
      await s.button('Write a skill').click()
      await field(s.page, 'Name').fill('Issue drawings')
      await s.page.getByLabel('When to use it').fill('Drawings are ready to go to site')
      await field(s.page, 'Steps').fill('1. Check every revision.\n2. Ask me before sending.')
      await s.page.getByRole('switch', { name: /Share with my company/ }).click()
      await s.button('Save').click()
      await s.page.getByText('Sent to your admin.').waitFor()
      assert.equal(await kept(s, 'Issue drawings'), null)
    } },
    { n: 'H5', way: 'Skills, as an admin', act: 'Press "Keep it" on one that somebody shared', must: 'The whole company has it', fresh: true, go: async (s) => {
      const boss = await s.as('boss')
      await view(s, 'Skills', boss)
      await s.button('Keep it', row(boss, 'Issue drawings')).click()
      await s.until('it is kept', async () => (await kept(s, 'Issue drawings')) !== null)
    } },
    { n: 'H6', way: 'Skills, "Bring in a file"', act: 'Choose a skill file and save it', must: 'Its name and steps are filled in, then it is mine', fresh: true, go: async (s) => {
      await view(s, 'Skills')
      const [pick] = await Promise.all([s.page.waitForEvent('filechooser'), s.button('Bring in a file').click()])
      await pick.setFiles({ name: 'SKILL.md', mimeType: 'text/markdown', buffer: Buffer.from('---\nname: Weekly round\ndescription: The weekly round is due\n---\n1. Walk through all floors.\n') })
      assert.match(await field(s.page, 'Steps').inputValue(), /Walk through all floors/)
      await s.button('Save').click()
      await s.until('it is mine', async () => (await s.q(`SELECT 1 AS x FROM "CoworkerNote" WHERE "organizationId" = $1 AND "kind" = 'skill' AND "status" = 'kept' AND "text" LIKE '%Walk through all floors%'`, s.firm)).length === 1)
    } },
    { n: 'H7', way: 'Skills, "Find a skill"', act: 'Write a word', must: 'Only skills with it are left', fresh: true, go: async (s) => {
      await view(s, 'Skills')
      await row(s.page, 'Late-task follow-up').waitFor()
      await s.page.getByLabel('Find a skill').fill('site notes')
      await row(s.page, 'Late-task follow-up').waitFor({ state: 'detached' })
      await row(s.page, 'Site notes').waitFor()
      await s.page.getByLabel('Find a skill').fill('zebra')
      await s.page.getByText('No skill fits these words.').waitFor()
    } },
    { n: 'H8', way: 'Skills, one of mine', act: 'Press "Change", save it, then "Undo last change"', must: 'First the new steps, then the old ones again', fresh: true, go: async (s) => {
      await view(s, 'Skills')
      await s.button('Change', row(s.page, 'Site notes')).click()
      await field(s.page, 'Steps').fill('1. Only the date.')
      await s.button('Save').click()
      await s.until('the new steps count', async () => (await kept(s, 'Site notes')) === '1. Only the date.')
      await s.button('Undo last change', row(s.page, 'Site notes')).click()
      await s.until('the old steps are back', async () => (await kept(s, 'Site notes'))?.includes('weather') === true)
    } },
    { n: 'H9', way: 'Skills, one of Forge’s', act: 'Press "Copy and change", save it', must: 'My own copy, Forge’s stays as it is', fresh: true, go: async (s) => {
      await view(s, 'Skills')
      await s.button('Copy and change', row(s.page, 'Late-task follow-up')).click()
      await s.button('Save').click()
      await row(s.page, 'Late-task follow-up (mine)').waitFor()
      await row(s.page, 'Late-task follow-up').waitFor()
    } },
    { n: 'H10', way: 'Skills, one of mine', act: 'Press "Delete" and say yes', must: 'It is gone', go: async (s) => { s.sure(); await s.button('Delete', row(s.page, 'Late-task follow-up (mine)')).click(); await row(s.page, 'Late-task follow-up (mine)').waitFor({ state: 'detached' }) } },
    { n: 'H11', way: 'Skills, one of Forge’s', act: 'Press "Use", then the cross on it in the new job', must: 'The new job has the skill and its coworker; the cross takes it off again', fresh: true, go: async (s) => {
      await view(s, 'Skills')
      await s.button('Use Late-task follow-up').click()
      const off = s.button('Without the skill Late-task follow-up')
      await off.waitFor()
      assert.equal(await s.page.getByRole('group', { name: 'Your team' }).getByRole('button', { name: 'Projects' }).getAttribute('aria-pressed'), 'true')
      await off.click()
      await off.waitFor({ state: 'detached' })
    } },
    { n: 'H12', way: 'Skills, one of mine', act: 'Press "Use" and send a job with it', must: 'The coworker has read the skill', fresh: true, go: async (s) => {
      await view(s, 'Skills')
      await s.button('Use Site notes').click()
      await s.box.fill('Write the notes for Holly Lane')
      await s.button('Send message').click()
      await s.talk.getByText('I follow your way of working.').waitFor()
    } },
    { n: 'H13', way: 'Skills, what I showed on my computer', act: 'Take out a step', must: 'It is gone before any coworker sees it', fresh: true, go: async (s) => {
      await view(s, 'Skills')
      const c = s.page.getByRole('article', { name: 'What you showed in portal.example' })
      await c.getByText('Pressed "Pay now" (Fees)').waitFor()
      await s.button('Take out step 2', c).click()
      await c.getByText('Pressed "Pay now" (Fees)').waitFor({ state: 'detached' })
    } },
    { n: 'H14', way: 'Skills, what I showed on my computer', act: 'Press "Delete"', must: 'It is gone', go: async (s) => { const c = s.page.getByRole('article', { name: 'What you showed in other.example' }); await s.button('Delete', c).click(); await c.waitFor({ state: 'detached' }) } },
    { n: 'H15', way: 'Skills, what I showed on my computer', act: 'Press "Make a skill"', must: 'A job starts that writes the skill, without the step taken out', go: async (s) => {
      await s.button('Make a skill', s.page.getByRole('article', { name: 'What you showed in portal.example' })).click()
      await s.talk.getByText('Make a skill from what I showed in portal.example.').first().waitFor()
      await s.talk.getByText('I have read what you showed.').waitFor()
    } },
  ],
}
