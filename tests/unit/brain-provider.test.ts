// RC1 (9 Dec 2026): document answers go to the brain (the 27B on TRIJYA-7
// through the connector) first, cloud models after, never the small local
// model; general chat keeps its own order. No network: pools are built from
// env only.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import * as provider from '../../lib/llm/provider'

// Pools are built lazily on first use, so this env is read by the first call.

process.env.TRIJYA_NAS_BASE_URL = 'https://nas.example.test/'
process.env.GROQ_API_KEYS = 'k1'
process.env.ASSISTANT_PROVIDER_ORDER = 'openai,local,groq,gemini,cerebras'
delete process.env.BRAIN_LLM_ENABLED
delete process.env.BRAIN_LLM_BASE_URL

test('brain URL comes from the connector unless set or turned off', () => {
  assert.equal(provider.brainBaseUrl({ TRIJYA_NAS_BASE_URL: 'https://nas.x/' }), 'https://nas.x/brain/v1')
  assert.equal(provider.brainBaseUrl({ TRIJYA_NAS_BASE_URL: 'https://nas.x', BRAIN_LLM_BASE_URL: 'http://b:1/v1/' }), 'http://b:1/v1')
  assert.equal(provider.brainBaseUrl({ TRIJYA_NAS_BASE_URL: 'https://nas.x', BRAIN_LLM_ENABLED: 'false' }), null)
  assert.equal(provider.brainBaseUrl({}), null)
})

test('the general order never includes the brain unless it is named', () => {
  assert.equal(provider.getProviderOrder().includes('brain'), false)
})

test('document answers try the brain first and never the small local model', () => {
  const order = provider.providerOrderFor({ prefer: ['brain'], exclude: ['local'] })
  assert.equal(order[0], 'brain')
  assert.equal(order.includes('local'), false)
  assert.deepEqual(order.slice(1), ['openai', 'groq', 'gemini', 'cerebras'])
})

test('the cross-check prefers a different model than the one that drafted', () => {
  const order = provider.providerOrderFor({ prefer: ['brain'], exclude: ['local'], deprioritize: ['brain'] })
  assert.equal(order.at(-1), 'brain')
  assert.equal(order[0], 'openai')
})

test('the brain is selected first and gets its own time limit', () => {
  const sel = provider.selectNextModel({ prefer: ['brain'], exclude: ['local'] })
  assert.equal(sel?.provider, 'brain')
  assert.equal(sel?.modelName, 'qwen3.8:27b')
  assert.equal(provider.providerTimeoutMs('brain', 45_000), 200_000)
  assert.equal(provider.providerTimeoutMs('groq', 45_000), 45_000)
})

test('a failed brain call rests it seconds, not a minute', () => {
  const before = Date.now()
  provider.reportProviderExhausted('brain')
  const next = provider.selectNextModel({ prefer: ['brain'], exclude: ['local'] })
  assert.notEqual(next?.provider, 'brain')          // resting now
  assert.ok(Date.now() - before < 1_000)
  const later = Date.now() + 6_000
  const realNow = Date.now
  Date.now = () => later
  try {
    assert.equal(provider.selectNextModel({ prefer: ['brain'], exclude: ['local'] })?.provider, 'brain')
  } finally {
    Date.now = realNow
  }
})
