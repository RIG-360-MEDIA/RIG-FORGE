// Plan section 5 (concurrency): two tabs answering different questions; last-writer conflict detected, user asked once.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { applyTurn, commitState, conflictQuestion, emptyState } from '../../../lib/assistant/clarify-v2/slots'

test('clarify.concurrent: different slots from two tabs are merged', () => {
  const base = applyTurn(emptyState('c'), 'FAR for a hotel').state
  const tabA = applyTurn(base, 'Dehradun').state
  const tabB = applyTurn(base, '2000 sq m').state
  const a = commitState(base, base, tabA)
  assert.ok(a.ok)
  const b = commitState(a.ok ? a.state : null, base, tabB)
  assert.ok(b.ok)
  if (!b.ok) return
  assert.equal(b.state.slots.state?.value, 'Uttarakhand')
  assert.equal(b.state.slots.plot_area?.value, 2000)
  assert.equal(b.state.slots.use?.value, 'hotel')
})

test('clarify.concurrent: the same slot changed differently in two tabs is a conflict, asked once', () => {
  const base = applyTurn(emptyState('c'), 'FAR for a hotel').state
  const tabA = applyTurn(base, '2000 sq m').state
  const tabB = applyTurn(base, '1500 sq m').state
  const a = commitState(base, base, tabA)
  assert.ok(a.ok)
  const b = commitState(a.ok ? a.state : null, base, tabB)
  assert.equal(b.ok, false)
  if (b.ok) return
  assert.deepEqual(b.conflicts.map((c) => c.slot), ['plot_area'])
  const q = conflictQuestion(b.conflicts, false)
  assert.match(q, /2,000 sq m \/ 1,500 sq m/)
  assert.equal(q.split('?').length - 1, 1)
})
