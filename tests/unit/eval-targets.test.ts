// The diagnosis targets (00-diagnosis-and-plan.md section 1), computed per run.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { targetMetrics } from '../../scripts/eval-compare'

test('targetMetrics: invented figures, version, abstain/clarify, false abstain, written answers, language gap', () => {
  const items = new Map([
    ['n1', { id: 'n1', type: 'numeric', category: 'version' }],
    ['n2', { id: 'n2', type: 'numeric', category: 'fact' }],
    ['a1', { id: 'a1', type: 'abstain', expected_behaviour: 'abstain', category: 'unanswerable' }],
    ['n1--hi', { id: 'n1--hi', type: 'numeric', category: 'version', language: 'hi' }],
  ])
  const rows = new Map<string, { id: string } & Record<string, unknown>>([
    ['n1', { id: 'n1', answer: 'FAR 2 [1]', figuresNotInCited: [] }],
    ['n2', { id: 'n2', answer: 'FAR 9 [1]', figuresNotInCited: ['9'] }],
    ['a1', { id: 'a1', answer: 'I could not find this in the bylaws.' }],
    ['n1--hi', { id: 'n1--hi', error: 'timeout' }],
  ])
  const outcomes = new Map([['n1', 'correct'], ['n2', 'wrong'], ['a1', 'correct'], ['n1--hi', 'error']] as const)
  const t = targetMetrics(items, rows, outcomes)
  assert.deepEqual(t.invented, { k: 1, n: 2 })
  assert.deepEqual(t.version, { k: 1, n: 1 }) // base items only; variants are the language slice
  assert.deepEqual(t.abstainClarify, { k: 1, n: 1 })
  assert.deepEqual(t.falseAbstain, { k: 0, n: 2 })
  assert.deepEqual(t.written, { k: 3, n: 4 })
  assert.deepEqual(t.language.hi, { base: { k: 1, n: 1 }, variant: { k: 0, n: 1 } })
})
