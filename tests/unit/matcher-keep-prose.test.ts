import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keepProseOn, mergeMatchedWithProse } from '../../lib/rag/matcher-keep-prose'

type H = { id: string; score: number }
const key = (h: H) => h.id
const rows: H[] = [{ id: 'r1', score: 0.9 }, { id: 'r2', score: 0.8 }]

test('flag off by default, on only for 1', () => {
  assert.equal(keepProseOn(undefined), false)
  assert.equal(keepProseOn(''), false)
  assert.equal(keepProseOn('true'), false)
  assert.equal(keepProseOn('1'), true)
})

test('prose clause survives after matched rows', () => {
  const out = mergeMatchedWithProse(rows, [{ id: 'p1', score: 0.7 }], 5, key)
  assert.deepEqual(out.map(key), ['r1', 'r2', 'p1'])
})

test('prose ordered by score, capped', () => {
  const prose = [{ id: 'a', score: 0.3 }, { id: 'b', score: 0.6 }, { id: 'c', score: 0.5 }]
  assert.deepEqual(mergeMatchedWithProse(rows, prose, 10, key).map(key), ['r1', 'r2', 'b', 'c'])
})

test('limit respected; matched keep priority', () => {
  const out = mergeMatchedWithProse(rows, [{ id: 'p1', score: 0.7 }], 2, key)
  assert.equal(out.length, 2)
  assert.deepEqual(out.map(key), ['r1', 'p1'])
  assert.deepEqual(mergeMatchedWithProse(rows, [{ id: 'p1', score: 0.7 }], 1, key).map(key), ['r1'])
})

test('no duplicates', () => {
  const out = mergeMatchedWithProse(rows, [{ id: 'r1', score: 0.99 }, { id: 'p1', score: 0.5 }, { id: 'p1', score: 0.4 }], 5, key)
  assert.deepEqual(out.map(key), ['r1', 'r2', 'p1'])
})

test('empty prose returns matched unchanged (within limit)', () => {
  assert.deepEqual(mergeMatchedWithProse(rows, [], 5, key), rows)
  assert.deepEqual(mergeMatchedWithProse(rows, [], 1, key).map(key), ['r1'])
})

import { selectProseCandidates } from '../../lib/rag/matcher-keep-prose'
import { hasRowStructure, documentPriority } from '../../lib/rag/query-match'

const wrongBand = { id: 'wb', score: 0.95, fileName: 'MDDA.pdf', text: 'Plot area 100-200 sq m: Front 3.0 m, Side 1.5 m. 200-500 sq m: Front 4.5 m, Side 3.0 m.' }
const wrongUse = { id: 'wu', score: 0.94, fileName: 'MDDA.pdf', text: 'Ropeway buildings: up to 1200 sq m: Front 6.0 m. 1200-1500 sq m: Front 7.5 m.' }
const proviso = { id: 'pv', score: 0.6, fileName: 'MDDA.pdf', text: 'Provided that the authority may relax the setback for a corner plot in special cases.' }
const model = { id: 'md', score: 0.7, fileName: 'Uttarakhand MBBL 2016.pdf', text: 'The setback shall be as the local body decides.' }
const sel = (c: typeof wrongBand[], hide = false) =>
  selectProseCandidates(c, { hasRows: hasRowStructure, hideModelDocs: hide, priorityOf: documentPriority }, (h) => h.text)

test('wrong-band and wrong-use table rows are not promoted', () => {
  assert.deepEqual(sel([wrongBand, wrongUse]).map(key), [])
  const out = mergeMatchedWithProse(rows, sel([wrongBand, wrongUse, proviso]), 5, key)
  assert.deepEqual(out.map(key), ['r1', 'r2', 'pv'])
})

test('a prose proviso is promoted behind matched rows', () => {
  assert.deepEqual(mergeMatchedWithProse(rows, sel([proviso]), 5, key).map(key), ['r1', 'r2', 'pv'])
})

test('model documents are excluded when hidden', () => {
  assert.equal(documentPriority(model.fileName) <= 1, true)
  assert.deepEqual(sel([model, proviso], true).map(key), ['pv'])
  assert.deepEqual(sel([model], false).map(key), ['md'])
})
