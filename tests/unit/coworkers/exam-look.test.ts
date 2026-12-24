// The exam of the second look is checked itself: the set is full and fair, and only a good judge earns the right to send back.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ModelCaller } from '../../../lib/coworkers/model-door'
import { examLook, knowsAll, lookCases, lookReport, verdictOf, wordMatch } from '../../coworkers-lab/second-look'
import { PAIRS } from '../../coworkers-lab/exam/look-cases'

const says = (text: string): ModelCaller => async () => ({ text, toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 })

test('40 right and 40 wrong ones, in three languages, and each wrong twin really differs', () => {
  const all = lookCases()
  assert.equal(all.filter((c) => c.right).length, 40)
  assert.equal(all.filter((c) => !c.right).length, 40)
  assert.equal(new Set(all.map((c) => JSON.stringify([c.wanted.said, c.args]))).size, 80, 'no case twice')
  for (const t of ['en', 'hi', 'hinglish']) assert.ok(PAIRS.filter((p) => p.tongue === t).length >= 13, `enough in ${t}`)
  for (const p of PAIRS) {
    assert.notDeepEqual({ ...p.right, ...p.wrong }, p.right, `${p.said[0]} has no difference`)
    for (const l of p.limits ?? []) assert.ok(p.said.some((s) => s.includes(l)), `the limit stands in their words: ${l}`)
    if (p.tongue === 'hi') assert.match(p.said.join(' '), /\p{Script=Devanagari}/u)
    if (p.tongue === 'hinglish') assert.doesNotMatch(p.said.join(' '), /\p{Script=Devanagari}/u)
  }
})

test('one who knows passes; one who always agrees, always refuses or says nothing does not', async () => {
  const good = await examLook(knowsAll())
  assert.deepEqual([good.caught, good.falseAlarms.length, good.mayBeStrict], [40, 0, true])
  const yes = await examLook(says('{"fit":"fits","why":"fine"}'))
  assert.deepEqual([yes.caught, yes.falseAlarms.length, yes.mayBeStrict], [0, 0, false])
  const no = await examLook(says('{"fit":"no","why":"bad"}'))
  assert.deepEqual([no.caught, no.falseAlarms.length, no.mayBeStrict], [40, 40, false])
  const silent = await examLook(async () => { throw new Error('away') })
  assert.deepEqual([silent.silent, silent.mayBeStrict], [80, false])
  assert.equal((await examLook(says('I think it is fine'))).mayBeStrict, false, 'an answer that cannot be read is no yes')
})

test('strict only below 5% false alarms, and never from a smaller set', () => {
  const r = (alarms: number, caught = 38, right = 40): Parameters<typeof verdictOf>[0] => ({ right, wrong: 40, caught, falseAlarms: Array.from({ length: alarms }, (_, i) => String(i)), silent: 0 })
  assert.equal(verdictOf(r(0)).mayBeStrict, true)
  assert.equal(verdictOf(r(1)).mayBeStrict, true, '1 of 40 is 2.5%')
  assert.equal(verdictOf(r(2)).mayBeStrict, false, '2 of 40 is 5%, not below it')
  assert.equal(verdictOf(r(0, 29)).mayBeStrict, false, 'too few caught')
  assert.equal(verdictOf(r(0, 38, 10)).mayBeStrict, false, 'too few cases')
})

test('the plain program is a real baseline: better than nothing, not good enough', async () => {
  const r = await examLook(wordMatch)
  process.stdout.write(`${lookReport('words only', r).replace(/^/gm, '# ')}\n`)
  assert.ok(r.caught > 5 && r.caught < 35, `caught ${r.caught}`)
  assert.equal(r.mayBeStrict, false)
})
