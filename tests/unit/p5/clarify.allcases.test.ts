// Plan ST5.05.03: "show all cases" at any time (first turn, mid-dialogue, Hindi, romanised); M-ABS-07 compliance 100%.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { clarifyStep } from '../../../lib/assistant/clarify-v2'
import { wantsAllCases } from '../../../lib/rag/answer-v2/answer-modes'

const PHRASES = ['show all cases', 'Show me all the cases', 'give all cases please', 'all cases', 'full table', 'sab cases dikhao', 'sabhi options batao', 'saare cases', 'सभी स्थितियाँ', 'सभी स्थितियां दिखाएँ', 'पूरी तालिका']

test('ST5.05.03: the all-cases phrases are recognised', () => {
  for (const p of PHRASES) assert.ok(wantsAllCases(p), p)
  for (const p of ['what is the case for hotels', 'in all states?', 'show the FAR', 'sab theek hai']) assert.ok(!wantsAllCases(p), p)
})

test('ST5.05.04 P8: "show all cases" in turn 1 gives the case table, no question', () => {
  for (const p of ['FAR for residential plots, show all cases', 'आवासीय प्लॉट का एफएआर, सभी स्थितियाँ', 'residential FAR sab cases']) {
    const step = clarifyStep({ content: p, stored: null, scope: 'ac', missing: ['state', 'plot_area'] })
    assert.equal(step.decision.kind, 'all_cases', p)
    assert.equal(step.decision.kind === 'all_cases' && step.decision.reason, 'asked')
  }
})

test('ST5.05.03: "show all cases" mid-dialogue stops asking', () => {
  const t1 = clarifyStep({ content: 'What is the FAR?', stored: null, scope: 'ac2', missing: ['state', 'plot_area', 'use'] })
  assert.equal(t1.decision.kind, 'ask')
  const t2 = clarifyStep({ content: 'just show all cases', stored: t1.state, scope: 'ac2', missing: ['state', 'plot_area', 'use'] })
  assert.equal(t2.decision.kind, 'all_cases')
  assert.equal(t2.state.asked.length, 1, 'no new question recorded')
})
