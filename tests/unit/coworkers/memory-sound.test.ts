// Finding a word however it is typed: Hindi letters, Hindi in English letters, and the usual slips. Measured on lists of
// real words, with the false hits counted too.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { sameSound, soundKey, soundOf } from '../../../lib/coworkers/memory-sound'
import { meaningOf } from '../../../lib/coworkers/memory-words'
import { aside, build } from '../../coworkers-lab/memory/pairs'

const same = (a: string, b: string): boolean => sameSound(soundKey(a), soundKey(b)) > 0
const measure = (set: typeof build) => ({ hits: set.same.filter(([a, b]) => same(a, b)).length, of: set.same.length, falseHits: set.other.filter(([a, b]) => same(a, b)).length, ofOther: set.other.length })

test('the list used while building: every spelling is found, and few others', () => {
  const m = measure(build)
  console.info('spelling, build list', JSON.stringify(m))
  assert.ok(m.of >= 60 && m.ofOther >= 60)
  assert.ok(m.hits >= m.of - 1, `${m.hits} of ${m.of}`)
  assert.ok(m.falseHits <= 5, `${m.falseHits} false`)
})

test('the list that was put aside: at least 85 in 100 found, at most 5 in 100 false', () => {
  const m = measure(aside)
  console.info('spelling, list put aside', JSON.stringify(m))
  assert.ok(m.of >= 60 && m.ofOther >= 60)
  assert.ok(m.hits / m.of >= 0.85, `${m.hits} of ${m.of}`)
  assert.ok(m.falseHits / m.ofOther <= 0.05, `${m.falseHits} false`)
})

test('it does not matter which spelling was stored and which is asked', () => {
  for (const [a, b] of [...build.same, ...aside.same]) assert.equal(sameSound(soundKey(a), soundKey(b)), sameSound(soundKey(b), soundKey(a)), `${a} ${b}`)
})

test('numbers are never near each other, and odd input does no harm', () => {
  assert.equal(same('2026', '2025'), false)
  assert.equal(same('९८', '98'), true)
  assert.equal(same('A-12', 'a12'), true)
  // A slip of one letter is forgiven, but a sheet size or a drawing number is a different thing.
  for (const [a, b] of [['sector62', 'sector62a'], ['block12', 'block12h'], ['a3', 'a4']] as const) assert.equal(same(a, b), false, `${a} ${b}`)
  assert.equal(soundKey('chhat'), soundKey('chat'), 'one key for both')
  for (const odd of ['', '   ', '\u093F\u093F', '🙂', '्', 'ə', '~', 'अ'.repeat(5000), 'a'.repeat(5000)]) assert.equal(typeof soundKey(odd), 'string')
  assert.equal(soundOf('छत की मरम्मत, 12 June').split(' ').length, 5)
})

test('trade words mean the same in both languages, and nothing else gets a meaning', () => {
  for (const [a, b] of [['roof', 'छत'], ['darwaza', 'door'], ['khidkee', 'window'], ['ठेकेदार', 'contractor'], ['naksha', 'drawing']] as const) assert.equal(meaningOf(a), meaningOf(b), `${a} ${b}`)
  for (const none of ['courage', 'asha', 'ramesh', 'zorvex', 'quickly', '2026']) assert.equal(meaningOf(none), null, none)
})
