import assert from 'node:assert/strict'
import test from 'node:test'

import { ProgressWatch } from '@/lib/coworkers/watch'

test('the same look now and then, with something new in between, is no circle; four in a row are', () => {
  const w = new ProgressWatch()
  for (let i = 0; i < 6; i++) {
    w.note('files__read', '{"file":"rates"}', 'the rates', true)
    assert.equal(w.verdict(), null, `look ${i + 1}`)
    for (let k = 0; k < 5; k++) w.note('files__read', `{"file":"${i}-${k}"}`, `page ${i}-${k}`, true)
  }
  for (let i = 0; i < 3; i++) { w.note('files__read', '{"file":"rates"}', 'the rates', true); assert.equal(w.verdict(), null) }
  w.note('files__read', '{"file":"rates"}', 'the rates', true)
  assert.equal(w.verdict(), 'going-in-circles')
})

test('it is told each time that it had this already, also when that was long ago', () => {
  const w = new ProgressWatch()
  w.note('files__read', 'a', 'same', true)
  for (let i = 0; i < 9; i++) w.note('files__read', `b${i}`, `other ${i}`, true)
  assert.match(w.note('files__read', 'a', 'same', true)!, /already did exactly this 1 time /)
})

test('two that take turns and bring nothing new are a circle too', () => {
  const w = new ProgressWatch()
  for (let i = 0; i < 4; i++) for (const x of ['a', 'b']) w.note('files__read', x, x, true)
  assert.equal(w.verdict(), 'going-in-circles')
})

test('finding is not getting on: only what is done with it counts for a longer stretch', () => {
  const w = new ProgressWatch()
  for (let i = 0; i < 9; i++) for (const t of ['web__search', 'files__find', 'chats__list']) assert.equal(w.note(t, `${i}`, `list ${t} ${i}`, true), null)
  assert.deepEqual([w.gained, w.verdict()], [0, null])
  w.note('web__read', 'page', 'its text', true)
  w.note('web__read', 'page 2', 'its text', true)
  w.note('web__read', 'page 3', 'broken', false)
  assert.equal(w.gained, 1)
})

test('opening tools is no step of the work: many in one message do not end a job, the same again and again does', () => {
  const w = new ProgressWatch()
  for (const g of ['web', 'mail', 'contacts', 'files', 'pc', 'tables', 'plan', 'day', 'board']) assert.equal(w.opened(g, 1), null)
  assert.equal(w.verdict(), null)
  assert.match(w.opened('web', 2)!, /opened these before/)
  assert.equal(w.opened('mail', 2), null, 'one word about it for each message')
  assert.equal(w.verdict(), null)
  w.opened('web', 3); w.opened('web', 4)
  assert.equal(w.verdict(), 'going-in-circles')
  const used = new ProgressWatch()
  for (let i = 0; i < 6; i++) { used.opened('web', i); used.note('web__read', `${i}`, `page ${i}`, true) }
  assert.equal(used.verdict(), null, 'used in between: no circle')
})

test('a page that says itself that it did not change is nothing new, whatever number it has now', () => {
  const go = (known: boolean): string[] => {
    const w = new ProgressWatch(), told: string[] = []
    for (let i = 0; i < 8; i++) { const hint = w.note('site__look', `{"page":${i}}`, `page ${i}: same as in step t1c0`, true, undefined, known); if (hint) told.push(hint) }
    return [...told.slice(0, 1), String(w.verdict())]
  }
  const [hint, end] = go(true)
  assert.match(hint!, /brought nothing new/)
  assert.equal(end, 'no-progress')
  assert.deepEqual(go(false), ['null'])
})

test('several searches in one message that find nothing new are one step, not several', () => {
  const w = new ProgressWatch(), hints: string[] = []
  w.note('bylaws__search', 'start', 'nothing found', true)
  const message = (n: number): void => { w.nextMessage(); for (let k = 0; k < 4; k++) { const h = w.note('bylaws__search', `${n}-${k}`, 'nothing found', true); if (h) hints.push(h) } }
  for (let n = 1; n <= 3; n++) message(n)
  assert.deepEqual([hints, w.verdict()], [[], null], 'three messages with twelve searches')
  message(4)
  assert.equal(hints.length, 1, 'told once, not once for each call')
  assert.match(hints[0]!, /The last 4 steps/)
  for (let n = 5; n <= 7; n++) message(n)
  assert.equal(w.verdict(), null)
  message(8)
  assert.equal(w.verdict(), 'no-progress', 'it still ends')
})

test('one new thing in a message is progress, whatever stands before or after it', () => {
  for (const at of [0, 1, 2]) {
    const w = new ProgressWatch()
    w.note('files__read', 'start', 'known', true)
    for (let n = 0; n < 7; n++) { w.nextMessage(); w.note('files__read', `${n}`, 'known', true) }
    w.nextMessage()
    for (let k = 0; k < 3; k++) w.note('files__read', `last ${k}`, k === at ? 'something new' : 'known', true)
    for (let n = 0; n < 7; n++) { w.nextMessage(); w.note('files__read', `again ${n}`, 'known', true) }
    assert.equal(w.verdict(), null, `new at place ${at}`)
    w.nextMessage(); w.note('files__read', 'end', 'known', true)
    assert.equal(w.verdict(), 'no-progress')
  }
})
