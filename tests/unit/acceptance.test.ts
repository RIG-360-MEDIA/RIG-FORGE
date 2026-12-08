// The client's four acceptance checks (brief 30 Nov 2026, section 4) as code.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  answeredFromLatest, figuresNotInCitedPassages, firstPassageIsLatest, olderPassagesMarked, olderShownOnlyIfAskedOrMarked, sameContentCopies, statesDocumentAndDate,
} from '../../lib/eval/acceptance'

const NEW = { fileName: 'MDDA Bye-laws 2025.pdf', text: 'up to 600 7.5 3.0 3.0' }
const OLD = { fileName: 'MDDA Bye-laws 2011.pdf', text: 'up to 600 6.0 2.0 2.0', superseded: true }
const item = { question: 'front setback for 500 sq m commercial', latestFile: NEW.fileName, expectedValue: '7.5', unit: 'm' as const, olderFile: OLD.fileName }

test('check 1: first passage and first cited document are the latest; the figure is right', () => {
  assert.ok(firstPassageIsLatest([NEW, OLD], item))
  assert.ok(!firstPassageIsLatest([OLD, NEW], item))
  const good = `**Source:** ${NEW.fileName}, dated 01 Apr 2025 [1]\n\nThe front setback is 7.5 m [1].`
  assert.ok(answeredFromLatest(good, [NEW, OLD], item))
  assert.ok(!answeredFromLatest('The front setback is 6.0 m [2].', [NEW, OLD], item))
  assert.ok(!answeredFromLatest('The front setback is 8.0 m [1].', [NEW, OLD], item))
})

test('check 2: figures not in cited passages are counted', () => {
  assert.deepEqual(figuresNotInCitedPassages('Front 7.5 m [1]. Rear 4.5 m [1].', [NEW], item.question), ['4.5'])
  assert.deepEqual(figuresNotInCitedPassages(`**Source:** ${NEW.fileName}, dated 01 Apr 2025 [1]\n\nFront 7.5 m [1].`, [NEW], item.question), [])
})

test('check 3: the first line names the cited document and a date', () => {
  assert.ok(statesDocumentAndDate(`**Source:** ${NEW.fileName}, dated 01 Apr 2025 [1]\n\nFront 7.5 m [1].`, [NEW]))
  assert.ok(!statesDocumentAndDate(`**Source:** ${NEW.fileName}, date not known [1]\n\nFront 7.5 m [1].`, [NEW]))
  assert.ok(!statesDocumentAndDate('Front 7.5 m [1].', [NEW]))
})

test('check 4: an older version is shown only when asked or marked Superseded', () => {
  assert.ok(olderShownOnlyIfAskedOrMarked('Front 7.5 m [1].', [NEW, OLD], item))
  assert.ok(!olderShownOnlyIfAskedOrMarked('Front 7.5 m [1]; earlier 6.0 m [2].', [NEW, OLD], item))
  assert.ok(olderShownOnlyIfAskedOrMarked(`Front 7.5 m [1].\n**Older version cited:** ${OLD.fileName}, dated 12 Apr 2011 — Superseded [2]`, [NEW, OLD], item))
  assert.ok(olderShownOnlyIfAskedOrMarked('Front 7.5 m [1]; earlier 6.0 m [2].', [NEW, OLD], { ...item, asksHistory: true }))
  assert.ok(olderPassagesMarked([NEW, OLD], item))
  assert.ok(!olderPassagesMarked([NEW, { ...OLD, superseded: false }], item))
})

test('same-content copies count as the document itself, and nothing else does', () => {
  const COPY = { fileName: 'MDDA Bye-laws 2025 (copy).pdf', text: NEW.text }
  const OLD_COPY = { fileName: 'Old bye-laws copy.pdf', text: OLD.text }
  const withCopies = { ...item, latestCopies: [COPY.fileName], olderCopies: [OLD_COPY.fileName] }
  // Retrieval half: a copy of the latest first passes; without the copy list it does not.
  assert.ok(firstPassageIsLatest([COPY, OLD], withCopies))
  assert.ok(!firstPassageIsLatest([COPY, OLD], item))
  assert.ok(!firstPassageIsLatest([OLD_COPY, NEW], withCopies))
  // Answer half: citing the copy with the right figure passes; the wrong figure still fails.
  assert.ok(answeredFromLatest('The front setback is 7.5 m [1].', [COPY, OLD], withCopies))
  assert.ok(!answeredFromLatest('The front setback is 6.0 m [1].', [COPY, OLD], withCopies))
  assert.ok(!answeredFromLatest('The front setback is 7.5 m [2].', [COPY, OLD_COPY], withCopies))
  // Check 4: a copy of the older document is held to the same rule as the older document.
  assert.ok(!olderPassagesMarked([NEW, OLD_COPY], withCopies))
  assert.ok(olderPassagesMarked([NEW, { ...OLD_COPY, superseded: true }], withCopies))
  assert.ok(!olderShownOnlyIfAskedOrMarked('Front 7.5 m [1]; earlier 6.0 m [2].', [NEW, OLD_COPY], withCopies))
})

test('sameContentCopies follows registry duplicate links both ways and transitively', () => {
  const rows = [
    { path: '/a/Compiled.pdf', fileName: 'Compiled.pdf', duplicateOf: null },
    { path: '/b/Compiled_I.pdf', fileName: 'Compiled_I.pdf', duplicateOf: '/a/Compiled.pdf' },
    { path: '/c/Compiled copy.pdf', fileName: 'Compiled copy.pdf', duplicateOf: '/b/Compiled_I.pdf' },
    { path: '/d/Other.pdf', fileName: 'Other.pdf', duplicateOf: null },
    { path: '/e/Dangling.pdf', fileName: 'Dangling.pdf', duplicateOf: '/gone/Missing.pdf' },
    // Same name in two folders: the name is the document either way.
    { path: '/f/main text.pdf', fileName: 'main text.pdf', duplicateOf: '/g/main text.pdf' },
    { path: '/g/main text.pdf', fileName: 'main text.pdf', duplicateOf: '/f/main text.pdf' },
  ]
  assert.deepEqual(sameContentCopies(rows, 'Compiled.pdf'), ['Compiled copy.pdf', 'Compiled_I.pdf'])
  assert.deepEqual(sameContentCopies(rows, 'compiled_i.PDF'), ['Compiled copy.pdf', 'Compiled.pdf'])
  assert.deepEqual(sameContentCopies(rows, 'Other.pdf'), [])
  assert.deepEqual(sameContentCopies(rows, 'Dangling.pdf'), [])
  assert.deepEqual(sameContentCopies(rows, 'main text.pdf'), [])
  assert.deepEqual(sameContentCopies(rows, 'Not in registry.pdf'), [])
})

test('check 4 (passages): an edition in force marked AMENDED by the latest document counts as marked; by another document it does not', () => {
  const BASE = { fileName: 'NBC_Vol1.pdf', text: 'J-6.4 ... exceed 6 m2' }
  const SLIP = { fileName: 'NBC AMENDMENT.pdf', text: "Substitute '10 m2' for '6 m2'" }
  const it = { question: 'kiosk area', latestFile: SLIP.fileName, olderFile: BASE.fileName, expectedValue: '10', unit: 'sqm' as const }
  assert.ok(olderPassagesMarked([SLIP, { ...BASE, amendedBy: ['NBC AMENDMENT.pdf'] }], it))
  assert.ok(!olderPassagesMarked([SLIP, { ...BASE, amendedBy: ['Some other G.O.pdf'] }], it))
  assert.ok(!olderPassagesMarked([SLIP, BASE], it))
})
