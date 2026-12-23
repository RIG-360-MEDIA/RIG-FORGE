// What would put a change on the PC back: only the rules, no PC.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { backOf, fitting, undoOf, type BackStep } from '../../../lib/coworkers/pc-back'

const move = (from: string, to: string, seen: string) => ({ from, to, seen })
const go = (steps: BackStep[], now: Record<string, string>, copies: string[] = []) => fitting(steps, new Map(Object.entries(now)), new Set(copies))

test('a chain of moves comes apart backwards, and only the ones that were done', () => {
  const args = { files: [move('b', 'c', '2'), move('a', 'b', '1'), move('x', 'y', '3')] }
  assert.deepEqual(backOf('move', args, { done: 2, notDone: [{ number: 3, why: 'x' }] }).steps.map((s) => [s.path, s.to]), [['b', 'a'], ['c', 'b']])
  assert.equal(undoOf('move', args, { done: 2, notDone: [{ number: 3, why: 'x' }] }), undefined, 'a part is no way back')
  assert.deepEqual(undoOf('move', { files: args.files.slice(0, 2) }, { done: 2, notDone: [] }), { tool: 'pc', action: 'move', args: { files: [{ from: 'b', to: 'a', seen: '1' }, { from: 'c', to: 'b', seen: '2' }] } })
})

test('without the exact version nothing is promised', () => {
  for (const [action, args, result] of [
    ['save', { path: 'a' }, { saved: 'a', bytes: 1 }], ['replace', { seen: '1' }, { replaced: 'a' }], ['folder', {}, {}], ['move', {}, { done: 1, notDone: [] }],
    ['copy', { files: [{ to: 'b' }] }, { done: 1, notDone: [] }], ['bin', { files: [{ path: 'a', seen: '1' }] }, { done: 1, notDone: [] }], ['list', {}, {}], ['move', null, null],
  ] as const) assert.equal(undoOf(action, args, result), undefined, action)
  assert.match(backOf('bin', { files: [{ path: 'a', seen: '1' }] }, { done: 1, notDone: [] }).cannot[0]!.why, /Windows bin/)
})

test('each step is judged against how the PC stands after the step before', () => {
  const old = (copy: string, seen: string, before: string): BackStep => ({ how: 'old-version', path: 'P', to: null, copy, seen, before })
  // Written over twice: 1 → 2 → 3.
  const twice = [old('c2', '3', '2'), old('c1', '2', '1')]
  assert.deepEqual(go(twice, { p: '3' }, ['c1', 'c2']).back.map((b) => b.copy), ['c2', 'c1'])
  assert.deepEqual(go(twice, { p: '2' }, ['c1', 'c2']).back.map((b) => b.copy), ['c1'], 'one of them is back already')
  assert.deepEqual(go(twice, { p: '1' }, ['c1', 'c2']), { back: [], cannot: [] })
  assert.deepEqual(go(twice, { p: '9' }, ['c1', 'c2']).cannot.map((c) => c.why), ['Somebody changed it since.', 'Somebody changed it since.'])
  assert.deepEqual(go(twice, { p: '3' }, ['c2']).cannot.map((c) => c.why), ['The old version is no longer kept.'])
  assert.deepEqual(go(twice, { p: '' }, ['c1', 'c2']).cannot[0]!.why, 'It is no longer there.')
  // Saved, then moved: the move first, then the bin.
  const saved: BackStep[] = [{ how: 'move', path: 'B', to: 'A', copy: null, seen: '1', before: '' }, { how: 'bin', path: 'A', to: null, copy: null, seen: '1', before: '' }]
  assert.deepEqual(go(saved, { b: '1', a: '' }).back.map((b) => b.how), ['move', 'bin'])
  assert.deepEqual(go(saved, { b: '1', a: '7' }), { back: [], cannot: [{ what: 'B', why: 'Another file stands in its old place now.' }, { what: 'A', why: 'Somebody changed it since.' }] })
  assert.deepEqual(go(saved, { b: '2', a: '' }).cannot, [{ what: 'B', why: 'Somebody changed it since.' }])
  assert.deepEqual(go([saved[0]!], { b: '', a: '1' }), { back: [], cannot: [] }, 'it was moved back by hand')
})
