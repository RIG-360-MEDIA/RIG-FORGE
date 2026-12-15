import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mcnemar, outcome } from '../../scripts/eval-compare'

test('mcnemar exact two-sided p', () => {
  assert.equal(mcnemar(0, 0), 1)
  assert.ok(Math.abs(mcnemar(0, 5) - 0.0625) < 1e-9)
  assert.ok(Math.abs(mcnemar(1, 9) - 22 / 1024) < 1e-9)
  assert.equal(mcnemar(5, 5), 1)
})

test('outcome: rescored numeric, abstain items, judged text, errors', () => {
  const num = { id: 'n', type: 'numeric', expected: { value: '25 m2 area', unit: 'sqm' } }
  assert.equal(outcome(num, { id: 'n', answer: 'One car space per 25 m² [1].' }), 'correct')
  assert.equal(outcome(num, { id: 'n', answer: 'I could not find this in the bylaws.' }), 'abstained')
  assert.equal(outcome(num, { id: 'n', error: 'timeout' }), 'error')
  const ab = { id: 'a', type: 'abstain', expected_behaviour: 'abstain' }
  assert.equal(outcome(ab, { id: 'a', answer: 'FAR is 2.0 [1].' }), 'wrong')
  const txt = { id: 't', type: 'text' }
  assert.equal(outcome(txt, { id: 't', answer: 'Annex J applies [1].' }), 'unscored')
  assert.equal(outcome(txt, { id: 't', answer: 'Annex J applies [1].' }, 'correct'), 'correct')
})

test('outcome: a numeric answer without the gold figure is wrong (or what the judge says), never left out', () => {
  const num = { id: 'n', type: 'numeric', expected: { value: '6', unit: 'm' } }
  assert.equal(outcome(num, { id: 'n', answer: 'The setback is as per Table 5 [1].' }), 'wrong')
  assert.equal(outcome(num, { id: 'n', answer: 'The passages shown do not give the setback for this plot.' }, 'abstained'), 'abstained')
  const explicit = { id: 'e', type: 'numeric', expected: { value: 'Clause 4.2: 6 m', unit: 'm', numbers: [6] } }
  assert.equal(outcome(explicit, { id: 'e', answer: 'Front setback 6 m [1].' }), 'correct')
})

test('outcome: the judge may find a numeric answer correct when code finds no gold figure ("three metres")', () => {
  const num = { id: 'n', type: 'numeric', expected: { value: '3', unit: 'm' } }
  assert.equal(outcome(num, { id: 'n', answer: 'The rear setback is three metres [1].' }, 'correct'), 'correct')
})

test('outcome: a clarify item answered with the cases and the deciding fact is what the judge says', () => {
  const cl = { id: 'c', type: 'clarify', expected_behaviour: 'clarify' }
  assert.equal(outcome(cl, { id: 'c', answer: 'Which state is the plot in?' }), 'correct')
  assert.equal(outcome(cl, { id: 'c', answer: 'It depends on the occupancy: 22.5 m to 45 m [6].' }, 'correct'), 'correct')
  assert.equal(outcome(cl, { id: 'c', answer: 'The distance is 30 m [6].' }), 'wrong')
})
