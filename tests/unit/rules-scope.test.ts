// Decision D-6: rules database scope, Uttarakhand and Uttar Pradesh first.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { byRulesScope, inRulesFirstScope, rulesFirstStates } from '../../lib/rules/scope'

test('D-6: default scope is Uttarakhand then Uttar Pradesh', () => {
  assert.deepEqual(rulesFirstStates({}), ['Uttarakhand', 'Uttar Pradesh'])
  assert.equal(inRulesFirstScope('uttarakhand', {}), true)
  assert.equal(inRulesFirstScope('Uttar Pradesh', {}), true)
  assert.equal(inRulesFirstScope('Delhi', {}), false)
  assert.equal(inRulesFirstScope(null, {}), false)
})

test('D-6: the scope can be widened by setting, and blank falls back', () => {
  const env = { RULES_FIRST_STATES: 'Uttarakhand, Uttar Pradesh, Delhi' }
  assert.equal(inRulesFirstScope('delhi', env), true)
  assert.deepEqual(rulesFirstStates({ RULES_FIRST_STATES: ' , ' }), ['Uttarakhand', 'Uttar Pradesh'])
})

test('D-6: work queues sort in-scope states first, in scope order', () => {
  const docs = [{ s: 'Delhi' }, { s: 'Uttar Pradesh' }, { s: null }, { s: 'Uttarakhand' }]
  assert.deepEqual(byRulesScope(docs, (d) => d.s, {}).map((d) => d.s), ['Uttarakhand', 'Uttar Pradesh', 'Delhi', null])
})
