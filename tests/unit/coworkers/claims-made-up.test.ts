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

test('the wide net leaves alone what was only found, and what happened on a day', () => {
  for (const s of ['I noticed that the gate was locked.', 'It seems the permit was released.', 'The permit was released on 3 May.', 'The lift was handed to the client on 12.04.2026.']) assert.deepEqual(look(s).open.map((d) => d.said.verb), [], s)
})

test('a day or a "told" in another part of the sentence does not hide what is said plainly', () => {
  assert.equal(look('Municipal officer ko inform kar diya, visit kal hogi.').open[0]?.said.weight, 'likely')
  assert.equal(look('Client ko rate ke baare mein bataya, letter bhej diya hai.').open[0]?.said.weight, 'likely')
})

test('one sentence three times: three times the same verdict', () => {
  const s = 'We sent the drawings to PMC on 3 May.'
  assert.deepEqual([1, 2, 3].map(() => [look(s).wrong.length, look(s).open.length]), [[0, 1], [0, 1], [0, 1]])
  const dated = ['We sent the drawings to PMC on 3 May.', 'On 3 May we emailed Ravi.', 'We have submitted the bid on 3 May 2026.', 'We have booked the hall on Friday, 8 January.', 'The letter went to PMC and we mailed Ravi last week.']
  const verdicts = (list: readonly string[]): string[] => list.map((x) => { const r = look(x); return `${x} ${r.wrong.length} ${r.open.length}` }).sort()
  const alone = verdicts(dated)
  for (const order of [dated, [...dated].reverse(), [...dated.slice(2), ...dated.slice(0, 2)]]) assert.deepEqual(verdicts(order), alone)
  // The day of a booking is the day it is booked for, not the day it was done.
  assert.ok(alone.every((x) => (/hall/.test(x) ? / 1 0$/ : / 0 1$/).test(x)), alone.join('\n'))
})

test('when there are too many to ask about, the plain ones are asked first', () => {
  const many = Array.from({ length: 12 }, (_, i) => `The form of flat ${i + 1} was processed.`)
  const asked = look([...many, 'The reminder for the site visit has been cancelled and Ravi was informed.'].join('\n')).open
  assert.ok(asked.length < 13)
  assert.ok(asked.some((d) => !d.said.wide), 'the last sentence is among them')
})

test('the same answer always gets the same verdict: nothing is remembered from the sentence before', () => {
  const lines = MADE_UP.flatMap((s) => s.lines)
  const once = lines.map((l) => JSON.stringify(look(l)))
  assert.deepEqual([...lines].reverse().map((l) => JSON.stringify(look(l))).reverse(), once)
})
