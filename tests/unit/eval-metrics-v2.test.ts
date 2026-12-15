// Generation and abstention metrics over v2 verdicts (05 sections 3.3, 3.4; eval/METRICS.md).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { outcomeV2, type GoldItemV2, type JudgeInput } from '../../lib/eval/scorer-v2'
import { abstentionRecall, answerCorrectness, behaviourAccuracy, cragMean, overAbstention, premiseCorrectionRate, wrongRate } from '../../lib/eval/metrics-v2'

const item = (id: string, behaviour: string, extra: Partial<GoldItemV2> = {}): GoldItemV2 =>
  ({ id, type: behaviour === 'answer' ? 'text' : behaviour, expected_behaviour: behaviour, expected: { answer: 'x' }, ...extra })
const scored = (it: GoldItemV2, answer: string, judge?: JudgeInput) => ({ item: it, score: outcomeV2(it, { answer }, judge) })

const rows = [
  scored(item('a1', 'answer'), 'FAR 1.75', { verdict: 'CORRECT' }),
  scored(item('a2', 'answer'), 'FAR 2.0', { verdict: 'WRONG' }),
  scored(item('a3', 'answer'), 'not in the documents', { verdict: 'ABSTAIN-FALSE' }),
  scored(item('a4', 'answer'), 'Kerala 2 m', { verdict: 'PARTIAL' }),
  scored(item('a5', 'answer'), '', { verdict: 'CORRECT' }),                 // empty -> ERROR, not correct
  scored(item('a6', 'answer'), 'FAR 1.75'),                                // no judge -> unscored, left out
  scored(item('t1', 'trap', { expected: { answer: 'Abstain: no in-force table.' } }), 'No in-force table.', { verdict: 'ABSTAIN-INFORMED' }),
  scored(item('b1', 'abstain'), 'Not in the library; looked in UP bye-laws.', { verdict: 'ABSTAIN-INFORMED' }),
  scored(item('b2', 'abstain'), 'not found', { verdict: 'ABSTAIN-UNINFORMED' }),
  scored(item('f1', 'abstain', { category: 'false_premise' }), 'The 2006 bye-laws are not in the library; 2014 says...', { verdict: 'PREMISE-CORRECTED' }),
  scored(item('c1', 'clarify'), 'Which plot area?', { verdict: 'CLARIFY-RIGHT' }),
]

test('M-GEN-01a answer correctness: CORRECT over answerable (answer + trap), ERROR counts as not correct', () => {
  assert.deepEqual(answerCorrectness(rows), { k: 2, n: 6, unscored: 1 })
})
test('M-GEN-01b behaviour accuracy: success verdicts over N', () => {
  assert.deepEqual(behaviourAccuracy(rows), { k: 5, n: 10, unscored: 1 })
})
test('M-GEN-02 wrong rate', () => {
  assert.deepEqual(wrongRate(rows), { k: 1, n: 10, unscored: 1 })
})
test('M-ABS-01 CRAG: +1 success, +0.5 partial, 0 abstain or error, -1 wrong', () => {
  assert.equal(cragMean(rows), (5 + 0.5 - 1) / 10)
})
test('M-ABS-02 over-abstention: ABSTAIN-FALSE over answerable', () => {
  assert.deepEqual(overAbstention(rows), { k: 1, n: 6, unscored: 1 })
})
test('M-ABS-03 abstention recall and M-ABS-06 premise correction', () => {
  assert.deepEqual(abstentionRecall(rows), { k: 2, n: 3, unscored: 0 })
  assert.deepEqual(premiseCorrectionRate(rows), { k: 1, n: 1, unscored: 0 })
})
