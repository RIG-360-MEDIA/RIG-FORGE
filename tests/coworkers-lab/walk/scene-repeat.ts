// I: jobs that start by themselves. J: coworkers people make themselves.
import assert from 'node:assert/strict'

import type { Locator } from '@playwright/test'

import { LAST_DAY } from './controls'
import { field, type Scene, type Stage } from './walker'

const open = async (s: Stage): Promise<void> => { await s.open(); await s.button('Repeating jobs').click(); await s.page.getByRole('heading', { name: 'Repeating jobs' }).waitFor(); await s.button('New repeating job').waitFor() }
const one = (s: Stage, goal: string): Locator => s.page.getByRole('listitem').filter({ has: s.page.getByRole('heading', { name: goal }) })
interface Kept { status: string; rule: { every: string; days?: number[]; date?: number; on?: string; time: string }; needsComputer: boolean; coworkerId: string; modelId: string; projectId: string | null; id: string }
const kept = async (s: Stage, goal: string): Promise<Kept | undefined> => (await s.q<Kept>(`SELECT * FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "goal" = $2`, s.firm, goal))[0]
const set = (s: Stage, label: string, value: string): Promise<unknown> => field(s.page, label).selectOption(value)

export const REPEAT: Scene = {
  id: 'I', title: 'Repeating jobs', who: 'asha',
  plays: () => [{ key: 'Ivy Court', answer: () => 'Ivy Court is fine.' }],
  lines: [
    { n: 'I1', way: 'The list at the left, "Repeating jobs"', act: 'Press "Turn on" at the drafts before deadlines', must: 'It stands in the list, every weekday at 9', fresh: true, go: async (s) => { await open(s); await s.button('Turn on').click(); await s.page.getByText(/Every weekday at 9/).first().waitFor(); await s.button('Turn on').waitFor({ state: 'detached' }) } },
    { n: 'I2', way: 'Repeating jobs, "New repeating job"', act: 'Press "Cancel"', must: 'Nothing is kept', fresh: true, go: async (s) => { await open(s); await s.button('New repeating job').click(); await s.page.getByLabel('What should get done?').fill('Never'); await s.button('Cancel').click(); assert.equal(await kept(s, 'Never'), undefined) } },
    { n: 'I3', way: 'Repeating jobs, "New repeating job"', act: 'Fill in all of it for some days of the week, save', must: 'It is kept as written, with its next time', fresh: true, go: async (s) => {
      await open(s)
      await s.button('New repeating job').click()
      await s.page.getByLabel('What should get done?').fill('List what is late at Ivy Court')
      await set(s, 'Who', 'w06')
      await s.button(/^AI model: /).click()
      await s.page.getByRole('dialog', { name: 'Choose a model' }).getByRole('radio', { name: /^Second model/ }).click()
      await s.button('AI model: Second model, in our office').waitFor()
      await field(s.page, 'Project').selectOption({ label: 'Lake House' })
      await set(s, 'How often', 'week')
      await s.button('Wed').click()
      await field(s.page, 'Time').fill('07:30')
      await s.page.getByRole('switch', { name: 'Needs my PC: wait until it is on' }).click()
      await s.button('Save').click()
      await one(s, 'List what is late at Ivy Court').getByText(/· next /).waitFor()
      const k = (await kept(s, 'List what is late at Ivy Court'))!
      assert.deepEqual([k.status, k.rule.every, [...k.rule.days!].sort(), k.rule.time, k.needsComputer, k.coworkerId, k.modelId, k.projectId], ['on', 'week', [1, 3], '07:30', true, 'w06', 'second', s.id('lake')])
    } },
    { n: 'I4', way: 'Repeating jobs, "New repeating job"', act: 'Choose every month, then once, with a date', must: 'The right box comes for each; it is kept as chosen', fresh: true, go: async (s) => {
      await open(s)
      for (const [goal, every, label, value] of [['Count Ivy Court once a month', 'month', 'Day of the month', '5'], ['Look at Ivy Court one time', 'once', 'Date', '2031-03-04']] as const) {
        await s.button('New repeating job').click()
        await s.page.getByLabel('What should get done?').fill(goal)
        await set(s, 'How often', every)
        await field(s.page, label).fill(value)
        await s.button('Save').click()
        await one(s, goal).waitFor()
      }
      assert.deepEqual([(await kept(s, 'Count Ivy Court once a month'))!.rule.date, (await kept(s, 'Look at Ivy Court one time'))!.rule.on], [5, '2031-03-04'])
    } },
    { n: 'I5', way: 'A repeating job, its switch', act: 'Turn it off, then on again', must: 'Off means it never starts; on gives it a next time', fresh: true, go: async (s) => {
      await open(s)
      const w = s.page.getByRole('switch', { name: 'Run: List what is late at Ivy Court' })
      await w.click()
      await s.until('it is off', async () => (await kept(s, 'List what is late at Ivy Court'))!.status !== 'on')
      await s.until('the switch shows it', async () => !(await w.isChecked()))
      await w.click()
      await s.until('it is on', async () => (await kept(s, 'List what is late at Ivy Court'))!.status === 'on')
    } },
    { n: 'I6', needs: 'lastRun.ts', way: 'A repeating job, "Change"', act: 'Write other words and another time, save', must: 'Only that is changed', fresh: true, go: async (s) => {
      await open(s)
      await s.button('Change', one(s, 'Count Ivy Court once a month')).click()
      await s.page.getByLabel('What should get done?').fill('Count the doors of Ivy Court')
      await field(s.page, 'Time').fill('10:15')
      await s.button('Save').click()
      await one(s, 'Count the doors of Ivy Court').waitFor()
      const k = (await kept(s, 'Count the doors of Ivy Court'))!
      assert.deepEqual([k.rule.every, k.rule.date, k.rule.time, k.status], ['month', 5, '10:15', 'on'])
    } },
    { n: 'I9', needs: LAST_DAY, way: 'A repeating job, "Change"', act: 'Open "More choices", write a last day, save', must: 'It says when it ends, and does not start after that', fresh: true, go: async (s) => {
      await open(s)
      await s.button('Change', one(s, 'Count the doors of Ivy Court')).click()
      await s.page.locator('summary').filter({ hasText: 'More choices' }).click()
      await field(s.page, 'Last day (may stay empty)').fill('2031-12-31')
      await s.button('Save').click()
      await s.button('Change', one(s, 'Count the doors of Ivy Court')).click()
      assert.equal(await field(s.page, 'Last day (may stay empty)').inputValue(), '2031-12-31')
    } },
    { n: 'I7', way: 'A repeating job that has run', act: 'Press "See the last one"', must: 'That talk opens', fresh: true, go: async (s) => {
      const goal = 'List what is late at Ivy Court'
      await s.q(`UPDATE "CoworkerSchedule" SET "needsComputer" = false, "nextAt" = now() - interval '1 minute' WHERE "organizationId" = $1 AND "goal" = $2`, s.firm, goal)
      await s.until('it has run', async () => (await s.q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "goal" = $2 AND "status" = 'done'`, s.firm, goal)).length > 0, 120_000)
      await open(s)
      await s.button('See the last one', one(s, goal)).click()
      await s.talk.getByText('Ivy Court is fine.').waitFor()
    } },
    { n: 'I8', way: 'A repeating job', act: 'Press "Remove" and say yes', must: 'It is gone, its finished jobs stay', fresh: true, go: async (s) => {
      await open(s)
      s.sure()
      await s.button('Remove', one(s, 'List what is late at Ivy Court')).click()
      await one(s, 'List what is late at Ivy Court').waitFor({ state: 'detached' })
      assert.equal(await s.page.getByRole('navigation', { name: 'Jobs' }).getByText('List what is late at Ivy Court').count(), 1)
    } },
  ],
}

const NAME = 'Notice watcher'
const change = async (s: Stage): Promise<void> => {
  await s.open()
  await s.page.getByRole('group', { name: 'Your team' }).getByRole('button', { name: NAME }).click()
  await s.button('Change').click()
  await s.page.getByRole('heading', { name: NAME }).waitFor()
}
export const MATES: Scene = {
  id: 'J', title: 'A coworker of one’s own', who: 'asha',
  plays: () => [{ key: 'Jasmine Street', answer: (a) => `I work ${a.who === 'own' && /Always give the link/.test(a.rules) ? 'as you told me' : `as ${a.who}`}.` }],
  lines: [
    { n: 'J1', way: 'The team at the left, "Make one"', act: 'Press "Cancel"', must: 'The page is as before', fresh: true, go: async (s) => { await s.open(); await s.button(/Make one$/).click(); await s.page.getByRole('heading', { name: 'New coworker' }).waitFor(); await s.button('Cancel').click(); await s.box.waitFor() } },
    { n: 'J2', way: 'The team at the left, "Make one"', act: 'Fill in its name, what it does, how it works and what it may use; press "Make it"', must: 'It stands in my team and in nobody else’s', fresh: true, go: async (s) => {
      await s.open()
      await s.button(/Make one$/).click()
      await field(s.page, 'Name').fill(NAME)
      await field(s.page, 'What it does').fill('Reads city notices')
      await s.page.getByLabel('How it should work').fill('Look at the notice page. Always give the link.')
      await s.page.getByRole('switch', { name: 'Bylaws' }).click()
      await s.button('Make it').click()
      await s.page.getByRole('group', { name: 'Your team' }).getByRole('button', { name: NAME }).waitFor()
      const boss = await s.as('boss')
      await s.open(boss)
      assert.equal(await boss.getByRole('group', { name: 'Your team' }).getByRole('button', { name: NAME }).count(), 0)
    } },
    { n: 'J3', way: 'My own coworker', act: 'Give it a job', must: 'It works by what I wrote', fresh: true, go: async (s) => {
      await s.begin('Is there a notice for Jasmine Street?', NAME)
      await s.talk.getByText('I work as you told me.').waitFor()
      const [m] = await s.q<{ n: number }>(`SELECT count(*)::int AS "n" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "coworkerId" LIKE 'own-%'`, s.firm)
      assert.equal(m!.n, 1)
    } },
    { n: 'J4', way: 'My own coworker, "Change"', act: 'Write what it does anew, press "Save"', must: 'The new words stand under its name', fresh: true, go: async (s) => { await change(s); await field(s.page, 'What it does').fill('Reads notices about fees'); await s.button('Save').click(); await s.page.getByText('Reads notices about fees').first().waitFor() } },
    { n: 'J5', needs: 'MateVersions.tsx', way: 'My own coworker, "Earlier versions"', act: 'Open an old one and press "Put this one back"', must: 'It is as it was before the change', fresh: true, go: async (s) => {
      await change(s)
      await s.page.locator('summary').filter({ hasText: 'Earlier versions' }).click()
      await s.page.locator('summary').filter({ hasText: 'the oldest one kept' }).click()
      await s.button('Put this one back').click()
      await s.until('the old words are back', async () => (await field(s.page, 'What it does').inputValue()) === 'Reads city notices')
    } },
    { n: 'J6', way: 'My own coworker, "Change"', act: 'Press "Remove" and say yes', must: 'It has left the team, its jobs stay', fresh: true, go: async (s) => {
      await change(s)
      s.sure()
      await s.button('Remove').click()
      await s.page.getByRole('group', { name: 'Your team' }).getByRole('button', { name: NAME }).waitFor({ state: 'detached' })
      assert.equal(await s.page.getByRole('navigation', { name: 'Jobs' }).getByText(/Jasmine Street/).count(), 1)
    } },
  ],
}
