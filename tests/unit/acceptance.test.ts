// The client's four acceptance checks (brief 30 Nov 2026, section 4) as code.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  answeredFromLatest, figuresNotInCitedPassages, firstPassageIsLatest, olderPassagesMarked, olderShownOnlyIfAskedOrMarked, statesDocumentAndDate,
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
