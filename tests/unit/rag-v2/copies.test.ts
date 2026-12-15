// RC9 (9 Dec 2026): 36 copies of the BIS model regulations must not fill the search's candidates.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dedupePassages, defaultCopyPreference, isCopy, passageFingerprint } from '../../../lib/rag/v2/copies'

const BODY = 'integrated parking management plans to reduce the parking requirements. The implementation of shared parking shall be as per the norms prescribed by the Authority for all buildings in the planning area'

test('copies cut a few characters apart share a fingerprint; other clauses do not', () => {
  assert.ok(isCopy(BODY, BODY.slice(2) + ' area'))
  assert.equal(passageFingerprint(BODY), passageFingerprint(`  ${BODY.replace(/ /g, '  ')}`))
  assert.ok(!isCopy(BODY, BODY.replace('reduce', 'increase')))
  assert.notEqual(passageFingerprint('FAR 1.75 for plots up to 150 sq m in plains areas of the state'), passageFingerprint('FAR 2.25 for plots up to 150 sq m in plains areas of the state'))
})

test('dedupePassages keeps the first copy and the order', () => {
  const hits = [{ id: 1, text: BODY }, { id: 2, text: BODY.slice(2) }, { id: 3, text: 'Slaughter house shall not be permitted within a radius of 10 km from aerodrome reference point under 9.5.2' }, { id: 4, text: BODY }]
  assert.deepEqual(dedupePassages(hits).map((h) => h.id), [1, 3])
  assert.deepEqual(dedupePassages(hits, 1).map((h) => h.id), [1])
})

test('a short passage with figures is fingerprinted (no loop over its own words)', () => {
  assert.notEqual(passageFingerprint('FAR 1.75'), passageFingerprint('FAR 2.0'))
})

// Red team 9 Dec (MAJOR 3): the fingerprint was an unordered word set.
const ROWS = 'Table 7 setbacks for residential plots in the plains. Plot area 200 to 500 sq m: front setback 3 m, rear setback 6 m, side setback 1.5 m; plots above 500 sq m follow the next table of these bye-laws'
const swap = ROWS.replace('front setback 3 m, rear setback 6 m', 'front setback 6 m, rear setback 3 m')

test('rows with swapped values, negations and other use labels are not copies', () => {
  assert.notEqual(passageFingerprint(ROWS), passageFingerprint(swap))
  assert.equal(dedupePassages([{ text: ROWS }, { text: swap }]).length, 2)
  const neg = 'A basement used for parking and services is counted in FAR when its height above ground level exceeds 1.2 m as per the norms of the Authority for all buildings'
  assert.equal(dedupePassages([{ text: neg }, { text: neg.replace('is counted', 'is not counted') }]).length, 2)
  const uses = 'Residential plots: FAR 1.5 and coverage 60 percent. Commercial plots: FAR 2.0 and coverage 40 percent, in the planning area of the Authority as notified'
  const swapped = 'Commercial plots: FAR 1.5 and coverage 60 percent. Residential plots: FAR 2.0 and coverage 40 percent, in the planning area of the Authority as notified'
  assert.equal(dedupePassages([{ text: uses }, { text: swapped }]).length, 2)
})

test('a copy shifted by a word at either end is still one candidate', () => {
  const shifted = 'the ' + ROWS.split(' ').slice(0, -1).join(' ')
  assert.equal(dedupePassages([{ text: ROWS }, { text: shifted }]).length, 1)
})

test('between copies with the same score, the preferred, in-force, newer document is kept, in the first copy\'s place', () => {
  const hits = [
    { id: 'model', text: BODY, score: 0.9, fileName: 'Final Standardized Development and Building Regulations.pdf', path: '/a/Final Standardized Development and Building Regulations.pdf' },
    { id: 'other', text: ROWS, score: 0.89, fileName: 'x.pdf', path: '/x.pdf' },
    { id: 'old', text: BODY, score: 0.9, fileName: 'Building Bye-laws 2016.pdf', path: '/b/Building Bye-laws 2016.pdf' },
    { id: 'new', text: BODY.slice(2), score: 0.895, fileName: 'Building Bye-laws 2022.pdf', path: '/b/Building Bye-laws 2022.pdf' },
  ]
  assert.deepEqual(dedupePassages(hits, Infinity, defaultCopyPreference).map((h) => h.id), ['new', 'other'])
  // A much better-scored copy is not replaced for its document.
  const far = [{ ...hits[0]!, score: 0.95 }, hits[2]!]
  assert.deepEqual(dedupePassages(far, Infinity, defaultCopyPreference).map((h) => h.id), ['model'])
})

// Red team 9 Dec (MINOR over-fetch): fetch more only when copies were removed.
import { fetchDistinct } from '../../../lib/rag/v2/copies'

test('fetchDistinct reads one page when there are no copies, more pages only to replace copies', async () => {
  const distinct = Array.from({ length: 50 }, (_, i) => ({ text: `clause ${i} ${'word '.repeat(i % 7)}unique text number ${i}` }))
  let pages: Array<[number, number]> = []
  const page = (all: Array<{ text: string }>) => async (offset: number, n: number) => { pages.push([offset, n]); const hits = all.slice(offset, offset + n); return { hits, read: hits.length } }
  assert.equal((await fetchDistinct(page(distinct), 10, 30, (h) => dedupePassages(h))).length, 10)
  assert.deepEqual(pages, [[0, 10]])
  pages = []
  const copies = distinct.flatMap((h) => [h, { ...h }])
  const got = await fetchDistinct(page(copies), 10, 30, (h) => dedupePassages(h))
  assert.equal(got.length, 10)
  assert.deepEqual(pages, [[0, 10], [10, 10]])
  pages = []
  assert.equal((await fetchDistinct(page(distinct.slice(0, 4)), 10, 30, (h) => dedupePassages(h))).length, 4)
  assert.deepEqual(pages, [[0, 10]]) // a short page means the end: no second request
  pages = []
  await fetchDistinct(page(copies.map(() => distinct[0]!)), 10, 30, (h) => dedupePassages(h))
  assert.deepEqual(pages, [[0, 10], [10, 10], [20, 10]]) // never past maxFetch
})

// Independent review 9 Dec (MINOR 8): figures in the first or last words were never compared.
test('passages differing only in a figure at an edge are not copies; a cut partial figure still is', () => {
  const body = 'for residential plots in the plains the setbacks shall be front 3 m rear 3 m and side'
  assert.equal(isCopy(`${body} 0`, `${body} 2`), false)
  assert.equal(isCopy(`FAR 2.0 ${body}`, `FAR 1.5 ${body}`), false)
  assert.equal(isCopy(`FAR 1.75 ${body} 1.5`, `.75 ${body} 1`), true) // cut inside "1.75" and "1.5"
})
