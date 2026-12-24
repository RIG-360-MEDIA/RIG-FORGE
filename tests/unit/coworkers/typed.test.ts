import assert from 'node:assert/strict'
import { test } from 'node:test'

import { changed, forSending, howOf, notTyped, whole } from '../../../components/coworkers/typed'
import { partsOf, split } from '../../../lib/coworkers/memory-typed'

/** Goes through the box step by step, as the page does. */
const box = (...steps: Array<[string, 'typed' | 'pasted' | 'link']>) => {
  let [text, parts] = ['', [] as ReturnType<typeof whole>]
  for (const [next, how] of steps) { parts = changed(parts, text, next, how); text = next }
  return { text, parts, split: split(text.trim(), partsOf(text.trim(), forSending(parts, text))) }
}

test('letters typed one after the other are one typed part', () => {
  assert.deepEqual(box(['H', 'typed'], ['He', 'typed'], ['Hey', 'typed']).parts, [{ from: 0, to: 3, how: 'typed' }])
})
test('a paste between typed words stays pasted, and the words around it stay typed', () => {
  assert.deepEqual(box(['Answer this:  Thanks', 'typed'], ['Answer this: PAY NOW Thanks', 'pasted']).split, { typed: ['Answer this:', 'Thanks'], pasted: ['PAY NOW'] })
})
test('words typed into the middle of a paste cut it in two, by the place of the cursor', () => {
  assert.deepEqual(split('one two three', changed(whole('one three', 'pasted'), 'one three', 'one two three', 'typed', 8)).typed, ['two'])
  assert.deepEqual(changed(whole('ab', 'typed'), 'ab', 'aXb', 'pasted', 99), changed(whole('ab', 'typed'), 'ab', 'aXb', 'pasted'), 'a cursor that makes no sense changes nothing')
})
test('what is deleted takes its mark along, and the rest moves', () => {
  assert.deepEqual(box(['abc', 'typed'], ['abcXYZ', 'pasted'], ['cXYZ', 'typed']).parts, [{ from: 0, to: 1, how: 'typed' }, { from: 1, to: 4, how: 'pasted' }])
  assert.deepEqual(box(['abc', 'typed'], ['', 'typed']).parts, [])
})
test('typing over a pasted text leaves nothing of it', () => {
  assert.deepEqual(box(['a long mail', 'pasted'], ['b', 'typed']).parts, [{ from: 0, to: 1, how: 'typed' }])
})
test('empty space around the words does not move the marks', () => {
  assert.deepEqual(box(['   hello ', 'typed'], ['   hello mail', 'pasted']).split, { typed: ['hello'], pasted: ['mail'] })
})
test('hundreds of small pieces count as pasted as a whole', () => {
  const text = 'ab'.repeat(150)
  const many = [...text].map((_, i) => ({ from: i, to: i + 1, how: i % 2 ? 'typed' as const : 'pasted' as const }))
  assert.deepEqual(forSending(many, text), whole(text, 'pasted'))
})
test('a paste, a drop and what undo brings back are no typing; keys are', () => {
  assert.deepEqual(['insertFromPaste', 'insertFromDrop', 'historyUndo', 'insertText', 'insertCompositionText', undefined].map(howOf), ['pasted', 'pasted', 'pasted', 'typed', 'typed', 'typed'])
})
test('a line behind a button is nobody\'s own words', () => {
  assert.deepEqual(split('Go on.', partsOf('Go on.', notTyped('Go on.').parts)), { typed: [], pasted: ['Go on.'] })
})
