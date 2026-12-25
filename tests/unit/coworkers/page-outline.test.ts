// The headings of a long page or paper: the right part can be opened at once.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { headingsAfter, restOf } from '../../../lib/coworkers/page-outline'

const filler = (n: number): string => Array.from({ length: n }, (_, i) => `The bidder shall read this paper with care, line ${i}, and keep to it.`).join('\n')
const PAPER = [
  'TOWN OFFICE TENDER PAPER', 'Contents', '1. Scope of Work ........ 3', '2. Who may bid ........ 9', 'Section III | 14', filler(20), 'TOWN OFFICE TENDER PAPER', '1. Scope of Work', filler(40), '1.1 Site and soil', filler(10), 'TOWN OFFICE TENDER PAPER',
  '2. Who may bid', filler(40), 'Item | Rate | Amount', '3 | 400 | 1200', 'SECTION III', 'Payment of bills', filler(20), 'SPECIAL CONDITIONS OF CONTRACT', filler(20), 'Annexure-A Form of bid', filler(5), 'खंड 4 भुगतान की शर्तें', filler(5), 'Signed by the town engineer on 5 January 2027',
].join('\n')

test('headings of a tender paper, with the place where each begins', () => {
  const got = headingsAfter(PAPER, 0)
  assert.deepEqual(got.map((h) => h.title), ['1. Scope of Work', '1.1 Site and soil', '2. Who may bid', 'SECTION III', 'SPECIAL CONDITIONS OF CONTRACT', 'Annexure-A Form of bid', 'खंड 4 भुगतान की शर्तें'])
  for (const h of got) assert.ok(PAPER.slice(h.from).startsWith(h.title), h.title)
  assert.ok(got[0]!.from > PAPER.indexOf('Contents') + 200, 'not the line in the contents')
  assert.deepEqual(headingsAfter(PAPER, got[3]!.from).map((h) => h.title), got.slice(3).map((h) => h.title), 'only what follows')
  const end = restOf(PAPER, got[3]!.from).at(-1)!
  assert.match(end.title, /^The end: .*Signed by the town engineer on 5 January 2027$/)
})

test('a web page uses its own headings; the higher ones stay when there are too many', () => {
  const page = Array.from({ length: 60 }, (_, i) => `${i % 6 === 0 ? '## Big' : '#### Small'} part ${i} [${i}]\nSome text about it.`).join('\n')
  const got = headingsAfter(page, 0)
  assert.deepEqual([got.length, got[0]!.title, got.every((h) => h.title.startsWith('Big'))], [10, 'Big part 0', true])
  const flat = Array.from({ length: 300 }, (_, i) => `## Part ${i} of the list\ntext`).join('\n')
  const spread = headingsAfter(flat, 0)
  assert.deepEqual([spread.length, spread.at(-1)!.title], [20, 'Part 285 of the list'])
})

test('ordinary lines are no headings; empty and huge texts are no trouble', () => {
  for (const l of ['The last date is 15 January 2027.', '15 January 2027 is the last date for bids', 'Item | Rate', '12 days', 'Rs 5,00,000', 'yes', '2 m', 'A long sentence that goes on and on, with many words, and is not a heading at all but only a line of text']) assert.deepEqual(headingsAfter(l, 0), [], l)
  assert.deepEqual([headingsAfter('', 0), restOf('', 0)], [[], []])
  const at = performance.now()
  for (const s of ['A'.repeat(3_000_000), '1. A\n'.repeat(400_000), '#'.repeat(1_000_000), '1.1.1.1.'.repeat(100_000), 'SECTION '.repeat(300_000)]) restOf(s, 0)
  assert.ok(performance.now() - at < 5000, `${performance.now() - at} ms`)
})

test('a list of contents without page numbers: each heading counts once, where its text stands', () => {
  const names = ['SCOPE OF THE WORK', 'WHO MAY TAKE PART', 'PAYMENT OF BILLS', 'TIME AND DELAY']
  const text = [...names, ...names.flatMap((n) => [n, filler(5)])].join('\n')
  const got = headingsAfter(text, 0)
  assert.deepEqual(got.map((h) => h.title), names)
  assert.ok(got.every((h) => h.from > 60 && h.from === text.lastIndexOf(h.title)))
})
