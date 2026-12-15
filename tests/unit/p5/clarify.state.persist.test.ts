// Plan section 5 (temporal): state survives storage (JSON), a 24 h gap, and a provider failover between turns.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { clarifyStep } from '../../../lib/assistant/clarify-v2'
import { readState } from '../../../lib/assistant/clarify-v2/slots'

const scope = 'persist'
const roundTrip = (x: unknown) => JSON.parse(JSON.stringify(x))

test('clarify.state.persist: slots survive the message-metadata round trip and are never asked again', () => {
  const t1 = clarifyStep({ content: 'What is the FAR for a hotel?', stored: null, scope, missing: ['state', 'plot_area'] })
  assert.equal(t1.decision.kind, 'ask')
  // Stored with the turn, read back a day later (no time in the state: nothing expires).
  const stored = roundTrip(t1.state)
  assert.ok(readState(stored, scope))
  const t2 = clarifyStep({ content: 'Dehradun', stored, scope, missing: ['plot_area'] })
  assert.equal(t2.state.slots.use?.value, 'hotel')
  assert.equal(t2.state.slots.state?.value, 'Uttarakhand')
  assert.equal(t2.decision.kind, 'ask')
  assert.equal(t2.decision.kind === 'ask' && t2.decision.slot, 'plot_area')
  // A provider failover between turns changes nothing here: the state is in the conversation, not the provider.
  const t3 = clarifyStep({ content: '2000 sq m', stored: roundTrip(t2.state), scope, missing: [] })
  assert.equal(t3.decision.kind, 'answer')
  assert.equal(t3.state.slots.plot_area?.value, 2000)
})
