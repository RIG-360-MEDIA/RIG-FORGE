// Plan ST5.05.01 (HARD): clarify state is scoped per user and conversation; no cross-user slot leakage.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { clarifyStep } from '../../../lib/assistant/clarify-v2'
import { applyTurn, clarifyScope, emptyState, readState } from '../../../lib/assistant/clarify-v2/slots'

test('ST5.05.01: scope keys differ by user and by conversation, and do not show the ids', () => {
  const a = clarifyScope('user-1', 'conv-1')
  assert.notEqual(a, clarifyScope('user-2', 'conv-1'))
  assert.notEqual(a, clarifyScope('user-1', 'conv-2'))
  assert.equal(a, clarifyScope('user-1', 'conv-1'))
  assert.doesNotMatch(a, /user|conv/)
})

test('ST5.05.01: a state stored under one scope is not read under another', () => {
  const mine = clarifyScope('user-1', 'conv-1')
  const theirs = clarifyScope('user-2', 'conv-9')
  const stored = applyTurn(emptyState(theirs), 'hotel on 2000 sq m in Dehradun').state
  assert.equal(readState(stored, mine), null)
  assert.ok(readState(stored, theirs))
})

test('ST5.05.01: a step under another scope starts empty: none of the other user\'s slots are used', () => {
  const other = applyTurn(emptyState(clarifyScope('user-2', 'c')), 'hotel on 2000 sq m in Dehradun').state
  const step = clarifyStep({ content: 'What is the FAR?', stored: other, scope: clarifyScope('user-1', 'c'), missing: ['state', 'plot_area', 'use'] })
  assert.equal(step.state.slots.use, undefined)
  assert.equal(step.state.slots.state, undefined)
  assert.equal(step.state.slots.plot_area, undefined)
  assert.equal(step.decision.kind, 'ask')
})
