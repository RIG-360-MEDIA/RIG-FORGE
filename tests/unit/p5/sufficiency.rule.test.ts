// Plan ST5.04.01: the rule arm of the sufficiency check, on fixture score lists.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { checkSufficiency, sufficiencyConfig, type SufficiencyPassage } from '../../../lib/rag/answer-v2/sufficiency'

const P = (score: number, extra: Partial<SufficiencyPassage> = {}): SufficiencyPassage => ({ score, fileName: 'MDDA Bylaws 2025.pdf', ...extra })
const cfg = { minTopScore: 0.5, supportScore: 0.45, minSupporting: 1 }

test('ST5.04.01: no passages is insufficient', () => {
  const r = checkSufficiency({ passages: [], allMatched: false, requirement: null }, cfg)
  assert.equal(r.sufficient, false)
  assert.deepEqual(r.reasons, ['no-passages'])
})

test('ST5.04.01: a strong passage with its row read is sufficient', () => {
  const r = checkSufficiency({ passages: [P(0.82, { values: 'Ground coverage 60%, FAR 1.5' }), P(0.6)], allMatched: true, requirement: 'FAR for a 200 sq m plot', questionClass: 'table_rule' }, cfg)
  assert.equal(r.sufficient, true)
  assert.ok(r.score >= 0.5)
})

test('ST5.04.01: a weak top score is insufficient', () => {
  const r = checkSufficiency({ passages: [P(0.31), P(0.2)], allMatched: false, requirement: null }, cfg)
  assert.equal(r.sufficient, false)
  assert.ok(r.reasons.some((x) => x.startsWith('top-score')))
  assert.ok(r.score < 0.5)
})

test('ST5.04.01: constraints not matched together and no row read is insufficient', () => {
  const r = checkSufficiency({ passages: [P(0.7)], allMatched: false, requirement: 'FAR for a 2,000 sq m hotel plot' }, cfg)
  assert.equal(r.sufficient, false)
  assert.ok(r.reasons.includes('constraints-unmatched'))
})

test('ST5.04.01: a table or calculation question with no row read is insufficient', () => {
  for (const questionClass of ['table_rule', 'calculation'] as const) {
    const r = checkSufficiency({ passages: [P(0.9)], allMatched: true, requirement: null, questionClass }, cfg)
    assert.equal(r.sufficient, false, questionClass)
    assert.ok(r.reasons.includes('no-row-for-figure'))
  }
  // A fact question needs no row.
  assert.equal(checkSufficiency({ passages: [P(0.9)], allMatched: true, requirement: null, questionClass: 'fact' }, cfg).sufficient, true)
})

test('ST5.04.01: thresholds come from the environment, with safe defaults', () => {
  assert.deepEqual(sufficiencyConfig({}), { minTopScore: 0.5, supportScore: 0.45, minSupporting: 1 })
  assert.deepEqual(sufficiencyConfig({ RAG_SUFFICIENCY_MIN_TOP: '0.3', RAG_SUFFICIENCY_SUPPORT: '0.2', RAG_SUFFICIENCY_MIN_SUPPORTING: '2' }), { minTopScore: 0.3, supportScore: 0.2, minSupporting: 2 })
  assert.equal(sufficiencyConfig({ RAG_SUFFICIENCY_MIN_TOP: 'abc' }).minTopScore, 0.5)
})

test('ST5.04.01: the score is a probability-like number for ECE (0..1, insufficient below 0.5)', () => {
  for (const s of [0, 0.2, 0.49, 0.5, 0.9, 1.4]) {
    const r = checkSufficiency({ passages: [P(s, { values: 'FAR 1.5' })], allMatched: true, requirement: null }, cfg)
    assert.ok(r.score >= 0 && r.score <= 1)
    assert.equal(r.sufficient, r.score >= 0.5)
  }
})
