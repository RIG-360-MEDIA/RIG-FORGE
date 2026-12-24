// M: the first visit of somebody new.
import assert from 'node:assert/strict'

import type { Scene } from './walker'

const FIRST = 'Your first visit'

export const FIRST_VISIT: Scene = {
  id: 'M', title: 'The first visit', who: 'ravi', needs: 'Welcome.tsx',
  lines: [
    { n: 'M1', way: 'The page, the first time', act: 'Press "Get a code"', must: 'A code to join the own PC', fresh: true, go: async (s) => { await s.open(); const w = s.part(FIRST); await w.getByText('Three things to begin with').waitFor(); await s.button('Get a code', w).click(); await w.locator('strong').filter({ hasText: /\S{4,}/ }).waitFor() } },
    { n: 'M2', way: 'The page, the first time', act: 'Press "Add"', must: 'After the fingerprint this step has its tick', fresh: true, go: async (s) => { await s.open(); const w = s.part(FIRST); await s.button('Add', w).click(); await s.button('Add', w).waitFor({ state: 'detached' }); assert.equal((await s.q(`SELECT 1 AS x FROM "CoworkerPasskey" WHERE "organizationId" = $1 AND "userId" = $2`, s.firm, s.me)).length, 1) } },
    { n: 'M3', way: 'The page, the first time', act: 'Press "Try it"', must: 'A safe first job stands in the box, not yet sent', fresh: true, go: async (s) => { await s.open(); await s.button('Try it', s.part(FIRST)).click(); await s.until('the words are there', async () => /Only look, change nothing/.test(await s.box.inputValue())) } },
    { n: 'M4', way: 'The page, the first time', act: 'Press "Not now"', must: 'It is put away for good', fresh: true, go: async (s) => { await s.open(); await s.button('Not now', s.part(FIRST)).click(); await s.part(FIRST).waitFor({ state: 'detached' }); await s.open(); await s.page.waitForTimeout(500); assert.equal(await s.part(FIRST).count(), 0) } },
  ],
}
