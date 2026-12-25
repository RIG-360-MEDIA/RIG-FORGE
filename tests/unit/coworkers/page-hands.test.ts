// The person's own mouse and keys on their way to the coworker's browser: the right place, the right order, nothing sent late.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { HandsLine, keyEvent, modifiersOf, placeOn, type HandsEvent } from '../../../components/coworkers/hands'
import { handsEvent } from '../../../lib/coworkers/browser-view'

const NONE = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }
const key = (k: string, code: string, keyCode: number, held = {}) => ({ key: k, code, keyCode, ...NONE, ...held })
const move = (x: number): HandsEvent => ({ kind: 'mouse', type: 'move', x, y: 1 })
const text = (t: string): HandsEvent => ({ kind: 'text', text: t })

test('a press on the small picture lands on the same place of the real page, and never beside it', () => {
  const box = { left: 100, top: 50, width: 640, height: 400 }
  assert.deepEqual(placeOn(box, { clientX: 420, clientY: 250 }), { x: 640, y: 400 })
  assert.deepEqual(placeOn(box, { clientX: 0, clientY: 0 }), { x: 0, y: 0 })
  assert.deepEqual(placeOn(box, { clientX: 9999, clientY: 9999 }), { x: 1279, y: 799 })
  assert.deepEqual(placeOn({ left: 0, top: 0, width: 0, height: 0 }, { clientX: 5, clientY: 5 }), { x: 1279, y: 799 })
})
test('held keys are counted as the browser there counts them', () => {
  assert.deepEqual([modifiersOf(NONE), modifiersOf({ ...NONE, altKey: true }), modifiersOf({ ...NONE, ctrlKey: true }), modifiersOf({ ...NONE, metaKey: true }), modifiersOf({ ...NONE, shiftKey: true })], [0, 1, 2, 4, 8])
})
test('a letter carries its text only when it goes down; with Ctrl it is an order and no letter', () => {
  assert.deepEqual(keyEvent(key('a', 'KeyA', 65), 'down'), { kind: 'key', type: 'down', key: 'a', code: 'KeyA', number: 65, text: 'a', modifiers: 0 })
  assert.equal((keyEvent(key('a', 'KeyA', 65), 'up') as { text?: string }).text, undefined)
  assert.equal((keyEvent(key('a', 'KeyA', 65, { ctrlKey: true }), 'down') as { text?: string }).text, undefined)
  assert.equal((keyEvent(key('Enter', 'Enter', 13), 'down') as { text?: string }).text, '\r')
  assert.equal((keyEvent(key('F5', 'F5', 116), 'down') as { text?: string }).text, undefined)
})
test('a paste and a keyboard that puts words together go another way', () => {
  for (const k of [key('v', 'KeyV', 86, { ctrlKey: true }), key('V', 'KeyV', 86, { metaKey: true }), key('Process', '', 229), key('a', 'KeyA', 229), key('Unidentified', '', 0), key('Dead', '', 0)]) assert.equal(keyEvent(k, 'down'), null, k.key)
})
test('the server takes everything the page can send', () => {
  const all = [placeOn({ left: 0, top: 0, width: 1, height: 1 }, { clientX: 5, clientY: 5 })].map((p): HandsEvent => ({ kind: 'mouse', type: 'wheel', ...p, dx: -5000, dy: 5000, modifiers: 15 }))
  for (const e of [...all, keyEvent(key('a', 'KeyA', 65), 'down'), keyEvent(key('Enter', 'Enter', 13), 'up'), text('नमस्ते'), { kind: 'answer', yes: false }]) assert.ok(handsEvent.safeParse(e).success, JSON.stringify(e))
})
test('one request at a time, in order; of a row of moves only the last goes', async () => {
  const sent: HandsEvent[][] = []
  let free = (): void => {}
  const line = new HandsLine(async (e) => { sent.push(e); if (sent.length === 1) await new Promise<void>((r) => { free = r }) }, () => assert.fail('nothing broke'))
  line.add(text('a'))
  await new Promise((r) => setTimeout(r, 5))
  line.add(move(1), move(2), text('b'), move(3)); line.add(move(4))
  assert.equal(sent.length, 1, 'the second waits for the first')
  free()
  await line.done()
  assert.deepEqual(sent, [[text('a')], [move(2), text('b'), move(4)]])
  const press: HandsEvent = { kind: 'mouse', type: 'down', x: 3, y: 1, button: 'left', clicks: 1, modifiers: 0 } as HandsEvent
  line.add(press, move(5))
  await line.done()
  assert.deepEqual(sent.slice(2).flat(), [press, move(5)], 'a press is never replaced by the move after it')
})
test('what could not be sent is dropped and never sent later; the next goes again', async () => {
  const sent: HandsEvent[][] = []
  let broken = true
  let told = 0
  const line = new HandsLine(async (e) => { if (broken) { line.add(text('typed meanwhile')); throw new Error('away') } sent.push(e) }, () => { told++ })
  line.add(text('secret'))
  await line.done()
  broken = false
  line.add(text('later'))
  await line.done()
  assert.deepEqual([told, sent], [1, [[text('later')]]])
})
test('at most 200 go in one request', async () => {
  const sizes: number[] = []
  const line = new HandsLine(async (e) => { sizes.push(e.length) }, () => {})
  line.add(...Array.from({ length: 450 }, () => text('x')))
  await line.done()
  assert.deepEqual(sizes, [200, 200, 50])
})
