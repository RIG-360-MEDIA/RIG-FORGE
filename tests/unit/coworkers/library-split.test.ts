import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { fitting } from '../../../lib/coworkers/library-offer'
import { checkPoints, figures } from '../../../lib/coworkers/library-learn'
import { MAX_PARTS, pageOf, splitDocument, type Split } from '../../../lib/coworkers/library-split'
import { noFigures } from '../../../lib/coworkers/tools-library'

const split = (t: string): Split => { const s = splitDocument(t); assert.ok(typeof s !== 'string', String(s)); return s }
const bare = (t: string): string => t.replace(/\[(?:page|piece) \d+\]/g, '').replace(/\s+/g, ' ').trim()
const filler = (n: number, about: string): string => Array.from({ length: n }, (_, i) => `Line ${i + 1} about ${about}: the owner shall keep a copy at the site office for every inspection.`).join('\n')
/** A made-up rule book: a contents page, a line at the top of every page, chapters of different length. */
const book = (chapters: number[], head = (n: number) => `CHAPTER ${n}\nRules of kind ${n}`): string => {
  let page = 2
  const body = chapters.map((pages, c) => Array.from({ length: pages }, (_, p) => `[page ${++page}]\nTown Rule Book 2031\n${p === 0 ? `${head(c + 1)}\n` : ''}${filler(20, `chapter ${c + 1} page ${page}`)}`).join('\n')).join('\n')
  return `[page 1]\nTown Rule Book 2031\n${filler(12, 'the beginning')}\n[page 2]\nTown Rule Book 2031\nContents\n${chapters.map((_, c) => `CHAPTER ${c + 1} Rules of kind ${c + 1} ........ ${c * 3 + 3}`).join('\n')}\n${body}`
}

test('by its own chapters: every word is kept, every part is short, and the pages are right', () => {
  const text = book([1, 6, 2, 1, 12, 3])
  const s = split(text)
  assert.equal(s.pages, 27)
  assert.deepEqual([...new Set(s.parts.map((p) => p.chapter))], ['Beginning', ...[1, 2, 3, 4, 5, 6].map((n) => `CHAPTER ${n}: Rules of kind ${n}`)])
  assert.equal(bare(s.parts.map((p) => p.text).join('\n')), bare(text), 'no word is lost or doubled')
  for (const p of s.parts) assert.ok(p.text.length <= 10_000, `${p.chapter} ${p.text.length}`)
  assert.deepEqual(s.parts.filter((p) => p.chapter.startsWith('CHAPTER 2:')).map((p) => [p.piece, p.pieces]), [[1, 2], [2, 2]])
  assert.deepEqual([s.parts[1]!.from, s.parts[1]!.to], [3, 3])
  assert.equal(s.parts.at(-1)!.to, 27)
  assert.deepEqual(splitDocument(text), s, 'the same every time')
  // Windows line ends make no difference.
  for (const end of ['\r\n', '\r']) assert.deepEqual(split(text.replace(/\n/g, end)).parts.map((p) => p.chapter), s.parts.map((p) => p.chapter))
})

test('a line at the top of every page is no chapter, also when it looks like one', () => {
  const text = [1, 2, 3, 4].map((n) => `[page ${n}]\nPART 2 TOWN RULES\n${n % 2 ? `CHAPTER ${n}\nRules of kind ${n}\n` : ''}${filler(14, `page ${n}`)}`).join('\n')
  assert.deepEqual(split(text).parts.map((p) => p.chapter).filter((c) => c !== 'Beginning'), ['CHAPTER 1: Rules of kind 1', 'CHAPTER 3: Rules of kind 3'])
})

test('numbered headings: a list inside a chapter does not cut it', () => {
  const text = `[page 1]\n1. Scope\n${filler(12, 'scope')}\n1. Bring the plan\n2. Bring the deed\n3. Bring the form\n${filler(4, 'more')}\n[page 2]\n2. Fees\n${filler(12, 'fees')}\n[page 3]\n3. Appeals\n${filler(12, 'appeals')}`
  assert.deepEqual(split(text).parts.map((p) => p.chapter), ['1. Scope', '2. Fees', '3. Appeals'])
})

test('Hindi chapters, loud headings, and a text without any heading', () => {
  assert.deepEqual(split(`[page 1]\nअध्याय १\nसामान्य नियम\n${'भवन की ऊंचाई नियम के अनुसार होगी\n'.repeat(30)}[page 2]\nअध्याय २\nपार्किंग\n${'हर फ्लैट के लिए एक कार की जगह होगी\n'.repeat(30)}`).parts.map((p) => p.chapter), ['अध्याय १: सामान्य नियम', 'अध्याय २: पार्किंग'])
  assert.deepEqual(split(`[page 1]\nLAYER NAMES\n${filler(12, 'layers')}\n[page 2]\nLINE WEIGHTS\n${filler(12, 'lines')}`).parts.map((p) => p.chapter), ['LAYER NAMES', 'LINE WEIGHTS'])
  const plain = split(Array.from({ length: 9 }, (_, i) => `[page ${i + 1}]\n${filler(30, `day ${i}`)}`).join('\n'))
  assert.match(plain.parts[0]!.chapter, /^Pages 1 to \d$/)
  assert.ok(plain.parts.length >= 3)
})

test('a file without pages is counted in pieces, also when it is one endless line', () => {
  const s = split(filler(150, 'a long note'))
  assert.equal(s.real, false)
  assert.match(s.parts[0]!.text, /^\[piece 1\]/)
  assert.equal(bare(s.parts.map((p) => p.text).join(' ')), bare(filler(150, 'a long note')))
  const line = split(filler(150, 'one line').replace(/\n/g, ' '))
  assert.ok(line.parts.length >= 2 && line.parts.every((p) => p.text.length <= 10_000))
})

test('nothing to read, only pictures of pages, and far too long', () => {
  assert.equal(splitDocument(''), 'nothing-to-read')
  assert.equal(splitDocument('[page 1]\n(no text on this page: a scan or a drawing)\n[page 2]\n(no text on this page: a scan or a drawing)\n[page 3]\n(no text on this page: a scan or a drawing)\n[page 4]\n(no text on this page: a scan or a drawing)'), 'nothing-to-read')
  assert.equal(splitDocument(Array.from({ length: MAX_PARTS + 5 }, (_, i) => `[page ${i + 1}]\n${filler(90, 'x')}`).join('\n')), 'too-long')
})

test('one page can be put together again, also when it was cut', () => {
  const s = split(`[page 1]\n${filler(5, 'one')}\n[page 2]\n${filler(200, 'two')}\n[page 3]\n${filler(5, 'three')}`)
  assert.ok(s.parts.filter((p) => p.from <= 2 && p.to >= 2).length >= 2)
  assert.equal(pageOf(s.parts, 2), filler(200, 'two'))
  assert.equal(pageOf(s.parts, 9), '')
})

const PART = { from: 14, to: 16, text: '[page 14]\nThe front margin of a plot over 500 sq m shall be 4.50 m and the fee is Rs 4,50,000.\n[page 15]\nसामने का मार्जिन ७.५ मीटर होगा\nParking is one car for each flat, except in\n[page 16]\nold villages of 200 houses.' }
test('a rule must stand on the page it names: figures, words and page are checked by code', () => {
  assert.deepEqual(figures('Rs 4,50,000 and 4.50 m, ७.५ m, clause 7.2.1, 1:50'), ['450000', '4.5', '7.5', '7.2.1', '1:50'])
  const wrong = (say: string, page: number): string[] => checkPoints(PART, [{ say, page }]).map((w) => w.why)
  assert.deepEqual(wrong('Front margin is 4.5 m for a plot over 500 sq m', 14), [])
  assert.deepEqual(wrong('The fee is Rs 450000', 14), [])
  assert.deepEqual(wrong('सामने का मार्जिन 7.5 मीटर होगा', 15), [])
  assert.deepEqual(wrong('One car for each flat, except in old villages of 200 houses', 15), [], 'a sentence may run on to the next page')
  assert.match(wrong('Front margin is 6 m', 14)[0]!, /6 does not stand on page 14/)
  assert.match(wrong('Front margin is 4.5 m', 16)[0]!, /4\.5 does not stand/)
  assert.match(wrong('One car for each flat', 17)[0]!, /not in this chapter/)
  assert.match(wrong('Swimming pools need a lifeguard and a fence around them', 14)[0]!, /this does not stand on page 14/)
  assert.deepEqual(checkPoints(PART, [{ say: 'Front margin is 4.5 m', page: 14 }, { say: 'Height is 99 m', page: 14 }]).map((w) => w.no), [2])
})

test('figures are left out of the short rules, so they are taken from the page', () => {
  assert.equal(noFigures('Plots of 500 to 1,000 sq m: 4.50 m, ७.५ मीटर (1:50)'), 'Plots of … to … sq m: … m, … मीटर (…)')
})

test('a document is named to a job only when the job is about it', () => {
  const books = [
    { id: 'a', name: 'Town Rule Book 2031', useWhen: 'Questions on setbacks, FSI, parking and height of buildings', titles: 'Parking\nHeight of buildings\nFees and papers' },
    { id: 'b', name: 'CAD standard', useWhen: 'How drawings, layers and sheets are named', titles: 'Layer names\nLine weights' },
  ]
  const names = (say: string): string[] => fitting(say, books).map((b) => b.id)
  assert.deepEqual(names('How much parking and what height is allowed on this plot?'), ['a'])
  assert.deepEqual(names('इस प्लॉट पर पार्किंग और ऊंचाई के नियम क्या हैं?'), ['a'])
  assert.deepEqual(names('Rename the layers of these drawings'), ['b'])
  // One word in common is not enough.
  for (const say of ['Is there parking near the station?', 'Write a birthday card for Meera', 'What is the weather tomorrow?', '', 'Send the paper to Ravi']) assert.deepEqual(names(say), [], say)
})
