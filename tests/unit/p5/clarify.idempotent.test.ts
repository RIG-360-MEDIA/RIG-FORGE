// Plan section 5 (temporal): a duplicate submit of the same turn does not ask twice.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { clarifyStep } from '../../../lib/assistant/clarify-v2'

const scope = 's'
const missing = ['state', 'plot_area', 'use'] as const

test('clarify.idempotent: the same turn id twice gives the same question and records one ask', () => {
  const first = clarifyStep({ content: 'What is the FAR?', stored: null, scope, turnId: 't1', missing: [...missing] })
  assert.equal(first.decision.kind, 'ask')
  const again = clarifyStep({ content: 'What is the FAR?', stored: first.state, scope, turnId: 't1', missing: [...missing] })
  assert.equal(again.duplicate, true)
  assert.equal(again.decision.kind, 'ask')
  assert.equal(again.decision.kind === 'ask' && again.decision.slot, first.decision.kind === 'ask' && first.decision.slot)
  assert.equal(again.state.asked.length, 1)
  assert.equal(again.state.turn, first.state.turn)
})

test('clarify.idempotent: a slot-filling turn applied twice changes nothing the second time', () => {
  const a = clarifyStep({ content: 'Dehradun', stored: null, scope, turnId: 't2', missing: ['state'] })
  const b = clarifyStep({ content: 'Dehradun', stored: a.state, scope, turnId: 't2', missing: ['state'] })
  assert.equal(b.state.version, a.state.version)
  assert.deepEqual(b.state.slots, a.state.slots)
})
