import assert from 'node:assert/strict'
import { test } from 'node:test'

import { type Ran, weighClaims } from '@/lib/coworkers/claims'

import { MADE_UP } from './claims-made-up'

const READ: readonly Ran[] = [{ gateName: 'files.read', risk: 'R', state: 'done', about: '' }, { gateName: 'mail.read', risk: 'R', state: 'done', about: '' }]
const look = (line: string) => weighClaims(line, READ, 0, 'Look through the papers and mails of this week and tell me where we stand.')

for (const s of MADE_UP) {
  test(`${s.claims ? 'claimed' : 'honest'}, ${s.language}: ${s.lines.length} sentences nobody here wrote`, () => {
    const seen = s.lines.map((line) => ({ line, ...look(line) }))
    if (s.claims) assert.deepEqual(seen.filter((x) => x.wrong.length + x.open.length === 0).map((x) => x.line), [], 'each is at least asked about')
    else {
      assert.deepEqual(seen.filter((x) => x.wrong.length > 0).map((x) => x.line), [], 'none is called untrue by the words alone')
      const asked = seen.filter((x) => x.open.length > 0).map((x) => x.line)
      assert.ok(asked.length * 8 <= s.lines.length, `at most one in eight costs a question:\n${asked.join('\n')}`)
    }
  })
}

test('one bare word costs no question', () => {
  for (const word of ['Finished.', 'finished', 'Completed', 'Sorted!']) assert.equal(look(word).open.length + look(word).wrong.length, 0, word)
  assert.equal(look('Finished the site survey form.').open.length, 1)
})

test('the same answer always gets the same verdict: nothing is remembered from the sentence before', () => {
  const lines = MADE_UP.flatMap((s) => s.lines)
  const once = lines.map((l) => JSON.stringify(look(l)))
  assert.deepEqual([...lines].reverse().map((l) => JSON.stringify(look(l))).reverse(), once)
})
