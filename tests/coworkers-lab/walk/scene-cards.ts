// C: cards that wait for a yes. What counts is what stands in Forge afterwards, never what a card or a coworker says.
import assert from 'node:assert/strict'

import type { Locator } from '@playwright/test'

import type { Asked, Reply } from './model-place'
import type { Scene, Stage } from './walker'

const OK = 'Needs your OK'
const card = (s: Stage): Locator => s.part(OK).last()
const tasks = (s: Stage, title: string): Promise<unknown[]> => s.q(`SELECT 1 AS x FROM "Task" WHERE "organizationId" = $1 AND "title" = $2`, s.firm, title)
const said = (s: Stage, text: string): Promise<unknown[]> => s.q(`SELECT 1 AS x FROM "ChatMessage" WHERE "senderId" = $1 AND "content" = $2`, s.me, text)
const statusOf = async (s: Stage): Promise<string> => (await s.q<{ status: string }>(`SELECT "status"::text AS "status" FROM "Task" WHERE "id" = $1`, s.id('t1')))[0]!.status
const firmOf = (key: string): string => `w-${key.toLowerCase()}`

/** Asks for one thing, then says how it went. After a no with words it asks once more, the way the person wants it. */
const asks = (tool: string, args: (all: string) => unknown, again?: RegExp) => (a: Asked): Reply => {
  const n = a.did(tool)
  if (n === 0 || (n === 1 && again?.test(a.last))) return { use: [[tool, args(a.last)]] }
  return /did this themselves/.test(a.last) ? 'Good, then it is done.' : /said no/i.test(a.last) ? 'Understood, I leave it.' : 'It is done.'
}

export const CARDS: Scene = {
  id: 'C', title: 'Yes and no', who: 'asha',
  before: async (s) => { await s.q(`INSERT INTO "CoworkerNote" ("id","organizationId","userId","kind","scope","topic","text","status","createdAt","changedAt") VALUES ($1,$2,$3,'fact','me','Old letterhead','Uses the green one','kept',now(),now())`, s.id('note'), s.firm, s.me) },
  plays: (key) => {
    const f = firmOf(key)
    const task = (title: string) => ({ project: { id: `${f}-lake`, name: 'Lake House' }, title, description: 'Measure all openings on the first floor, and write down the height of each lintel.', person: null, due: '2027-03-04', priority: 'HIGH' })
    const note = (text: string) => ({ to: { kind: 'person', id: `${f}-ravi`, name: 'Ravi' }, text })
    /** The person's own text comes back word for word. */
    const own = (last: string, first: string): string => /change nothing else:\\?n?\s*([^"\n]+)/.exec(last)?.[1]?.trim() ?? first
    return [
      { key: 'Cedar One', answer: asks('tasks.create', (last) => task(/back door/.test(last) ? 'Measure the back doors' : 'Measure the doors'), /back door/) },
      { key: 'Cedar Two', answer: asks('chats.send', () => note('The doors are measured.')) },
      { key: 'Cedar Three', look: { fit: 'unclear', why: 'You asked for a list, not for a message.' }, answer: asks('chats.send', () => note('Please bring the list.')) },
      { key: 'Cedar Four', answer: asks('chats.send', (last) => note(own(last, 'Hi, come at 9.')), /change nothing else/) },
      { key: 'Cedar Five', answer: asks('chats.send', () => note('The keys are with me.')) },
      { key: 'Cedar Eight', answer: (a) => (a.did('chats.send') === 0 ? { use: [['chats.send', note('The lift is booked.')]] } : a.did('chats.send') === 1 ? { use: [['chats.send', note('The lift comes on Monday.')]] } : 'Ravi knows.') },
      { key: 'Cedar Seven', answer: asks('tasks.status', () => ({ task: { id: `${f}-t1`, name: 'Send drawings' }, status: 'DONE' })) },
      { key: 'Cedar Six', answer: asks('memory.forget', () => ({ note: { id: `${f}-note`, topic: 'Old letterhead' } })) },
    ]
  },
  lines: [
    { n: 'C1', way: 'A card "Needs your OK"', act: 'Read it', must: 'Everything a yes covers, in full, before anything has happened', fresh: true, go: async (s) => {
      await s.begin('Make a task for Cedar One: measure the doors', 'Projects')
      const c = card(s)
      for (const w of ['Measure the doors', 'Lake House', 'Measure all openings on the first floor, and write down the height of each lintel.', 'HIGH']) await c.getByText(w).first().waitFor()
      assert.equal((await tasks(s, 'Measure the doors')).length, 0, 'nothing has happened yet')
    } },
    { n: 'C2', needs: 'WaitCard.tsx', way: 'A card, "No, because…"', act: 'Press "Back", open it again, write what is wrong, press "Tell them"', must: 'Nothing is done; a new card comes with the change', go: async (s) => {
      await s.button('No, because…', card(s)).click()
      await s.button('Back', card(s)).click()
      await s.button('No, because…', card(s)).click()
      await card(s).getByLabel(/No, because/).fill('only the back doors')
      await s.button('Tell them', card(s)).click()
      await card(s).getByText('Measure the back doors').first().waitFor()
      assert.equal((await tasks(s, 'Measure the doors')).length, 0)
    } },
    { n: 'C3', way: 'A card for a change', act: 'Press "Do it"', must: 'It is done once in Forge, and the talk goes on', go: async (s) => {
      const title = s.has('WaitCard.tsx') ? 'Measure the back doors' : 'Measure the doors'
      await s.button('Do it', card(s)).click()
      await s.talk.getByText('It is done.').waitFor()
      assert.equal((await tasks(s, title)).length, 1)
    } },
    { n: 'C4', way: 'A card for something that is sent, on a new device', act: 'Press "Add this device"', must: 'After the fingerprint the card offers "Send it"', fresh: true, go: async (s) => {
      await s.begin('Tell Ravi about Cedar Two', 'Projects')
      await card(s).getByText('The doors are measured.').waitFor()
      await s.button('Add this device', card(s)).click()
      await s.button('Send it', card(s)).waitFor()
      assert.equal((await said(s, 'The doors are measured.')).length, 0, 'adding the device sends nothing')
    } },
    { n: 'C5', way: 'A card for something that is sent', act: 'Press "Send it"', must: 'The message is in the chat of that person, once', go: async (s) => {
      await s.button('Send it', card(s)).click()
      await s.talk.getByText('It is done.').waitFor()
      assert.equal((await said(s, 'The doors are measured.')).length, 1)
    } },
    { n: 'C6', way: 'A card for something that is sent', act: 'Press "Don’t"', must: 'Nothing is sent and the coworker knows', fresh: true, go: async (s) => {
      await s.begin('Make a list for Cedar Three', 'Projects')
      await card(s).getByText('Please bring the list.').waitFor()
      if (s.has('Warnings.tsx')) await card(s).getByRole('alert').getByText(/not clear that you asked for this/).waitFor()
      await s.button(/^Don.t$/, card(s)).click()
      await s.talk.getByText('Understood, I leave it.').waitFor()
      assert.equal((await said(s, 'Please bring the list.')).length, 0)
    } },
    { n: 'C7', needs: 'WaitCard.tsx', way: 'A card with a text, "Edit"', act: 'Press "Edit", write the text, press "Save", then "Send it"', must: 'Exactly the person’s own text is sent', fresh: true, go: async (s) => {
      await s.begin('Tell Ravi when to come to Cedar Four', 'Projects')
      await s.button('Edit', card(s)).click()
      const box = card(s).getByRole('textbox', { name: 'Text', exact: true })
      assert.equal(await box.inputValue(), 'Hi, come at 9.')
      await box.fill('Please come at 10, by the gate.')
      await s.button('Save', card(s)).click()
      await card(s).getByText('You changed this.').waitFor()
      await card(s).getByText('Please come at 10, by the gate.').waitFor()
      assert.equal((await said(s, 'Please come at 10, by the gate.')).length, 0, 'saving it is no yes')
      if (await s.button('Add this device', card(s)).count()) await s.button('Add this device', card(s)).click()
      await s.button('Send it', card(s)).click()
      await s.talk.getByText('It is done.').waitFor()
      assert.deepEqual([(await said(s, 'Please come at 10, by the gate.')).length, (await said(s, 'Hi, come at 9.')).length], [1, 0])
    } },
    { n: 'C8', needs: 'WaitCard.tsx', way: 'A card', act: 'Press "I did it myself"', must: 'It is not done a second time, and the coworker goes on', fresh: true, go: async (s) => {
      await s.begin('Tell Ravi about the keys of Cedar Five', 'Projects')
      await s.button('I did it myself', card(s)).click()
      await s.talk.getByText('Good, then it is done.').waitFor()
      assert.equal((await said(s, 'The keys are with me.')).length, 0)
    } },
    { n: 'C9', way: 'A card for something that is deleted', act: 'Press "Delete it"', must: 'Only that one thing is gone', fresh: true, go: async (s) => {
      await s.begin('Forget the old letterhead of Cedar Six', 'Projects')
      await card(s).getByText('Old letterhead').first().waitFor()
      if (await s.button('Add this device', card(s)).count()) await s.button('Add this device', card(s)).click()
      await s.button('Delete it', card(s)).click()
      await s.talk.getByText('It is done.').waitFor()
      assert.equal((await s.q(`SELECT 1 AS x FROM "CoworkerNote" WHERE "id" = $1 AND "status" = 'kept'`, s.id('note'))).length, 0)
    } },
    { n: 'C10', needs: 'JobTitle.tsx', way: 'The talk, under a message that was sent', act: 'Look at it', must: 'It says what was sent, with the proof from Forge', fresh: true, go: async (s) => {
      await s.open(s.page, `?job=${(await s.job('Cedar Two')).id}`)
      await s.page.getByRole('list', { name: 'What was sent' }).getByRole('listitem').getByText(/Ravi/).first().waitFor()
    } },
    { n: 'C11', needs: 'JobTitle.tsx', way: 'A change that was made, in the list of steps', act: 'Press "Undo", then "Leave it"', must: 'A card shows what would happen; after "Leave it" the change stands', fresh: true, go: async (s) => {
      await s.begin('Send drawings is finished at Cedar Seven', 'Projects')
      await s.button('Do it', card(s)).click()
      await s.talk.getByText('It is done.').waitFor()
      assert.equal(await statusOf(s), 'DONE')
      await s.talk.locator('summary').first().click()
      await s.button(/^Undo: /).first().click()
      const back = s.part('Take this back?')
      await back.getByText(/to do|TODO/i).first().waitFor()
      await s.button('Leave it', back).click()
      await back.waitFor({ state: 'detached' })
      assert.equal(await statusOf(s), 'DONE')
    } },
    { n: 'C12', needs: 'JobTitle.tsx', way: 'A change that was made, in the list of steps', act: 'Press "Undo", then "Take it back"', must: 'It is as it was before, and the step says so', go: async (s) => {
      if (!(await s.button(/^Undo: /).first().isVisible())) await s.talk.locator('summary').first().click()
      await s.button(/^Undo: /).first().click()
      await s.button('Take it back', s.part('Take this back?')).click()
      await s.until('the task is open again', async () => (await statusOf(s)) === 'TODO')
      await s.talk.getByText(/Taken back/).first().waitFor({ state: 'attached' })
    } },
    { n: 'C14', needs: 'ShownBy.tsx', way: 'A second card for the same person in one job', act: 'Read it, then press "Send it"', must: 'It warns that this person already got something; the first card does not', fresh: true, go: async (s) => {
      const warns = /Something was already prepared for, or sent to, the same person or on the same page in this job\./
      await s.begin('Tell Ravi about the lift of Cedar Eight', 'Projects')
      await card(s).getByText('The lift is booked.').first().waitFor()
      assert.equal(await card(s).getByText(warns).count(), 0)
      await s.button('Send it', card(s)).click()
      await card(s).getByText('The lift comes on Monday.').first().waitFor()
      await card(s).getByText(warns).first().waitFor()
      await s.button('Send it', card(s)).click()
      await s.talk.getByText('Ravi knows.').waitFor()
    } },
  ],
}
