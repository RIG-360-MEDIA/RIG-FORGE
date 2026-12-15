// Plan ST5.05.02 e / M-ABS-08 (HARD): turns <= required parameters + 1, then the case table.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { clarifyStep } from '../../../lib/assistant/clarify-v2'

test('clarify.loopbound: a user who never answers ends in a case table within required + 1 turns', () => {
  const required = ['state', 'plot_area', 'use'] as const
  let stored: unknown = null
  let turns = 0
  let last = ''
  for (; turns < 10; turns++) {
    const step = clarifyStep({ content: turns === 0 ? 'What is the FAR?' : 'hmm ok', stored, scope: 'lb', missing: [...required] })
    stored = step.state
    last = step.decision.kind
    if (step.decision.kind !== 'ask') break
  }
  assert.equal(last, 'all_cases')
  assert.ok(turns + 1 <= required.length + 1, `${turns + 1} turns`)
})

test('clarify.loopbound: a cooperative user is asked each missing slot once and then answered', () => {
  const replies = ['Dehradun', '200 sq m', 'residential']
  let stored: unknown = null
  let missing: Array<'state' | 'plot_area' | 'use'> = ['state', 'plot_area', 'use']
  const asked: string[] = []
  let step = clarifyStep({ content: 'What is the FAR?', stored, scope: 'lb2', missing })
  for (const r of replies) {
    if (step.decision.kind !== 'ask') break
    asked.push(step.decision.slot)
    stored = step.state
    missing = missing.filter((m) => m !== (step.decision.kind === 'ask' ? step.decision.slot : ''))
    step = clarifyStep({ content: r, stored, scope: 'lb2', missing })
  }
  assert.equal(new Set(asked).size, asked.length, 're-ask violations: 0')
  assert.ok(asked.length <= 3)
  assert.equal(step.decision.kind, 'answer')
})
