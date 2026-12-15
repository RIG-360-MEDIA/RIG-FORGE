// Plan ST4.03.03: egress gate by data class (gap A2, D-08, RT2-23).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { egressDecision, policyFor, DATA_CLASSES, DEFAULT_CLASS_POLICIES } from '../../lib/llm/egress'
import { buildRouterConfig, RouterConfigError } from '../../lib/llm/router-config'

const ORDER = ['openai', 'groq', 'gemini', 'cerebras', 'local'] as const
const cfg = buildRouterConfig({
  LLM_PROVIDER_TERMS: JSON.stringify({
    openai: { tier: 'paid', noTraining: true },
    groq: { tier: 'free', noTraining: false },
    gemini: { tier: 'paid', noTraining: false },
    // cerebras: no record -> unknown
  }),
})

test('NAS passages or questions go to the local host only', () => {
  assert.deepEqual(egressDecision(ORDER, 'nas', cfg).allowed, ['local'])
})

test('bylaws go only to paid providers whose terms exclude training (and local)', () => {
  const d = egressDecision(ORDER, 'bylaws', cfg)
  assert.deepEqual(d.allowed, ['openai', 'local'])
  assert.deepEqual(d.removed, ['groq', 'gemini', 'cerebras'])
})

test('a free-tier provider never receives a user question, whatever the class', () => {
  for (const c of DATA_CLASSES) {
    assert.ok(!egressDecision(ORDER, c, cfg).allowed.includes('groq'), `class ${c}`)
  }
})

test('assistant classes keep today\'s providers except a recorded free tier', () => {
  assert.deepEqual(egressDecision(ORDER, 'assistant_gmail', cfg).allowed, ['openai', 'gemini', 'cerebras', 'local'])
})

test('mixed bylaws and NAS content: local only', () => {
  const d = egressDecision(ORDER, ['bylaws', 'nas'], cfg)
  assert.deepEqual(d.allowed, ['local'])
  assert.equal(d.policy, 'local_only')
})

test('missing or unknown class is treated as NAS (fail closed)', () => {
  for (const input of [undefined, [], 'not-a-class' as never, ['bylaws', 'bogus'] as never]) {
    const d = egressDecision(ORDER, input, cfg)
    assert.deepEqual(d.allowed, ['local'], JSON.stringify(input))
    assert.equal(d.failClosed, true)
  }
})

test('ID-gated content is sent nowhere', () => {
  assert.deepEqual(egressDecision(ORDER, 'id_gated', cfg).allowed, [])
  assert.deepEqual(egressDecision(ORDER, ['bylaws', 'id_gated'], cfg).allowed, [])
})

test('config may tighten a class but never loosen NAS or ID-gated', () => {
  const tight = buildRouterConfig({ LLM_DATA_CLASS_POLICY: '{"assistant_whatsapp":"local_only"}' })
  assert.equal(policyFor('assistant_whatsapp', tight.classPolicies).policy, 'local_only')
  assert.throws(() => buildRouterConfig({ LLM_DATA_CLASS_POLICY: '{"nas":"paid_no_training"}' }), RouterConfigError)
  assert.throws(() => buildRouterConfig({}, { overrides: { LLM_DATA_CLASS_POLICY: '{"id_gated":"local_only"}' } }), RouterConfigError)
  assert.throws(() => buildRouterConfig({ LLM_DATA_CLASS_POLICY: '{"bylaws":"everywhere"}' }), RouterConfigError)
})

test('every class has a default policy', () => {
  for (const c of DATA_CLASSES) assert.ok(DEFAULT_CLASS_POLICIES[c], c)
})
