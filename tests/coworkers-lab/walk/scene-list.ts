// F: the list at the left, the phone, the person's own Chrome, and the bell.
import assert from 'node:assert/strict'

import type { Scene } from './walker'

export const LIST: Scene = {
  id: 'F', title: 'The list, the phone and the own Chrome', who: 'asha',
  plays: () => [{ key: 'Fern Hill', answer: () => 'Fern Hill is noted.' }],
  lines: [
    { n: 'F1', way: 'The list at the left', act: 'Press a job', must: 'Its talk opens, with where it stands', fresh: true, go: async (s) => {
      await s.begin('Note the roof of Fern Hill')
      await s.begin('Note the floor of Fern Hill')
      const jobs = s.page.getByRole('navigation', { name: 'Jobs' })
      await jobs.getByRole('button', { name: /roof of Fern Hill/ }).click()
      await s.talk.getByText('Note the roof of Fern Hill').first().waitFor()
      await s.talk.getByText('Fern Hill is noted.').waitFor()
    } },
    { n: 'F2', way: 'The glass at the top left', act: 'Write a word of a job', must: 'Only jobs with that word are left; without one it says so', fresh: true, go: async (s) => {
      await s.open()
      const jobs = s.page.getByRole('navigation', { name: 'Jobs' })
      await jobs.getByText(/floor of Fern Hill/).waitFor()
      await s.button('Find a job').click()
      await s.page.getByLabel('Find a job by its words').fill('floor')
      await jobs.getByText(/roof of Fern Hill/).waitFor({ state: 'detached' })
      assert.equal(await jobs.getByText(/floor of Fern Hill/).count(), 1)
      await s.page.getByLabel('Find a job by its words').fill('zebra')
      await jobs.getByText('No job has those words.').waitFor()
      await s.button('Find a job').click()
      await jobs.getByText(/roof of Fern Hill/).waitFor()
    } },
    { n: 'F3', way: 'The plus at the top left', act: 'Press it', must: 'A clean first page', go: async (s) => { await s.page.getByRole('navigation', { name: 'Jobs' }).getByText(/roof of Fern Hill/).click(); await s.talk.waitFor(); await s.button('New job').click(); assert.equal(await s.box.inputValue(), '') } },
    { n: 'F4', way: 'On a phone', act: 'Open the list, close it, open it and press a job', must: 'The list covers the page and goes away again', fresh: true, go: async (s) => {
      await s.page.setViewportSize({ width: 390, height: 800 })
      await s.open()
      const seen = (): Promise<boolean> => s.page.evaluate(`(() => { const r = document.querySelector('aside[aria-label="Coworkers and jobs"]').getBoundingClientRect(); return r.right > 40 && r.left < 350 && r.width > 40 })()`) as Promise<boolean>
      assert.equal(await seen(), false, 'closed at first')
      await s.button('Show coworkers and jobs').click()
      await s.until('the list is open', seen)
      await s.button('Close this list').click()
      await s.until('the list is closed', async () => !(await seen()))
      await s.button('Show coworkers and jobs').click()
      await s.page.getByRole('navigation', { name: 'Jobs' }).getByText(/roof of Fern Hill/).click()
      await s.talk.getByText('Note the roof of Fern Hill').first().waitFor()
      await s.page.setViewportSize({ width: 1280, height: 900 })
    } },
    { n: 'F5', way: '"Your Chrome" at the bottom left', act: 'Open it and press "Get a code"', must: 'A code to type in the add-on', fresh: true, go: async (s) => { await s.open(); await s.button(/^Your Chrome/).click(); /* The first visit has such a button too. */ await s.button('Get a code', s.page.locator('div').filter({ has: s.button(/^Your Chrome/) }).last()).click(); await s.page.getByText(/Type this code in the Forge add-on within five minutes/).locator('strong').filter({ hasText: /\S{4,}/ }).waitFor() } },
    { n: 'F6', way: '"Your Chrome", a connected computer', act: 'Press "Remove"', must: 'It is gone from the list and can no longer be used', fresh: true, go: async (s) => {
      await s.q(`INSERT INTO "CoworkerComputer" ("id","organizationId","userId","kind","name","publicKey","createdAt") VALUES ($1,$2,$3,'chrome','Chrome on the office PC',$4,now())`, s.id('pc'), s.firm, s.me, s.id('key'))
      await s.open()
      await s.button(/^Your Chrome/).click()
      await s.page.getByText('Chrome on the office PC').waitFor()
      await s.button('Remove').click()
      await s.page.getByText('Chrome on the office PC').waitFor({ state: 'detached' })
      assert.equal((await s.q(`SELECT 1 AS x FROM "CoworkerComputer" WHERE "id" = $1 AND "removedAt" IS NULL`, s.id('pc'))).length, 0)
    } },
    { n: 'F7', way: 'The bell of Forge', act: 'Press a note about a job', must: 'That talk opens', fresh: true, go: async (s) => { await s.open(s.page, `?job=${(await s.job('roof of Fern Hill')).id}`); await s.talk.getByText('Note the roof of Fern Hill').first().waitFor() } },
    // Found by the first walk: a page that asks again before the last answer came throws every answer away.
    { n: 'F9', needs: 'Beside.tsx', way: 'A slow line', act: 'Press a job while each answer needs three seconds', must: 'The talk still opens', fresh: true, go: async (s) => {
      await s.open()
      await s.page.route('**/api/coworkers/jobs**', async (r) => { await new Promise((f) => setTimeout(f, 3000)); await r.continue().catch(() => {}) })
      try {
        await s.page.getByRole('navigation', { name: 'Jobs' }).getByText(/roof of Fern Hill/).click()
        await s.talk.getByText('Note the roof of Fern Hill').first().waitFor()
      } finally { await s.page.unrouteAll({ behavior: 'ignoreErrors' }) }
    } },
    { n: 'F8', needs: 'NeedsYou.tsx', way: 'The bell of Forge', act: 'Press a note about a repeating job', must: 'The repeating jobs open', fresh: true, go: async (s) => { await s.open(s.page, '?repeat=1'); await s.page.getByRole('heading', { name: 'Repeating jobs' }).waitFor() } },
  ],
}
