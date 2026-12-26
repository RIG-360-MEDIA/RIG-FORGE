// Red team RT-B-08 (plan ST4.03.03, D-08): with router v2 on, the egress gate
// covers EVERY model selection (selectNextModel), not only streamPlainAnswer:
// the main chat tool loop, generate(), proposals. A call without a class, a
// tool set that can return NAS text, or a conversation that already carried
// NAS text is treated as NAS (local host only). With v2 off only the text of
// office files is held back: it goes to OFFICE_TEXT_PROVIDERS and nowhere else.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { effectiveDataClass, gatedOrder, historyCarriesNas } from '../../lib/llm/egress'
import { buildRouterConfig, setRouterConfig } from '../../lib/llm/router-config'

const TERMS = JSON.stringify({ openai: { tier: 'paid', noTraining: true }, groq: { tier: 'paid', noTraining: true, undatedReason: 'none offered' } })
const V2 = buildRouterConfig({ LLM_ROUTER_V2: 'true', LLM_PROVIDER_TERMS: TERMS }, { unclassed: {} })
const V1 = buildRouterConfig({ LLM_PROVIDER_TERMS: TERMS })
const ORDER = ['openai', 'groq', 'local'] as const

test('a tool set that can return NAS text adds the nas class', () => {
  assert.deepEqual(effectiveDataClass('assistant_chat', ['list_members', 'nas_search']), ['assistant_chat', 'nas'])
  assert.deepEqual(effectiveDataClass('assistant_chat', ['nas_read']), ['assistant_chat', 'nas'])
  assert.deepEqual(effectiveDataClass(['assistant_chat'], ['gh_list']), ['assistant_chat'])
  assert.equal(effectiveDataClass(undefined, ['gh_list']), undefined, 'no class stays no class (= NAS downstream)')
  assert.deepEqual(effectiveDataClass(undefined, ['nas_list']), ['nas'])
})

test('a conversation that already carried NAS text is NAS', () => {
  assert.equal(historyCarriesNas([{ provider: 'nas', model: 'nas-index' }]), true)
  assert.equal(historyCarriesNas([{ provider: 'openai', model: 'nas-read' }]), true)
  assert.equal(historyCarriesNas([{ provider: 'groq', model: 'x', toolCalls: [{ name: 'nas_semantic_search' }] }]), true)
  assert.equal(historyCarriesNas([{ provider: 'groq', model: 'x', toolCalls: [{ name: 'gh_list' }] }, { provider: null, model: null, toolCalls: null }]), false)
})

test('v2 on: no class, or NAS, leaves only the local host; a classed chat keeps the cloud', () => {
  assert.deepEqual(gatedOrder(ORDER, undefined, V2), ['local'])
  assert.deepEqual(gatedOrder(ORDER, ['assistant_chat', 'nas'], V2), ['local'])
  assert.deepEqual(gatedOrder(ORDER, 'assistant_chat', V2), ['openai', 'groq', 'local'])
})

test('v2 off: other text keeps its order, office text never reaches a free service', () => {
  const all = ['openai', 'local', 'groq', 'gemini', 'cerebras'] as const
  assert.deepEqual(gatedOrder(all, undefined, V1), [...all])
  assert.deepEqual(gatedOrder(all, 'assistant_chat', V1), [...all])
  assert.deepEqual(gatedOrder(all, 'nas', V1), ['openai', 'local'])
  assert.deepEqual(gatedOrder(all, ['assistant_chat', 'nas'], V1), ['openai', 'local'])
  assert.deepEqual(gatedOrder(all, 'id_gated', V1), ['openai', 'local'])
  const own = buildRouterConfig({ OFFICE_TEXT_PROVIDERS: 'local' })
  assert.deepEqual(gatedOrder(all, 'nas', own), ['local'], 'one setting keeps it on our own machine')
  assert.throws(() => buildRouterConfig({ OFFICE_TEXT_PROVIDERS: 'nobody' }))
})

test('selectNextModel applies the gate on every path (main chat loop, generate, proposals)', async () => {
  process.env.ASSISTANT_ENABLED = 'true'
  process.env.GROQ_API_KEYS = 'fake-groq-key'
  process.env.LOCAL_LLM_BASE_URL = 'http://127.0.0.1:9/v1'
  const warn = console.warn
  console.warn = () => {}
  try {
    const { selectNextModel } = await import('../../lib/llm/provider')
    setRouterConfig(V2)
    assert.equal(selectNextModel({ deprioritize: ['local'] })?.provider, 'local', 'no class: NAS, local only')
    assert.equal(selectNextModel({ deprioritize: ['local'], dataClass: ['assistant_chat', 'nas'] })?.provider, 'local')
    assert.equal(selectNextModel({ deprioritize: ['local'], dataClass: 'assistant_chat' })?.provider, 'groq')
    assert.equal(selectNextModel({ order: ['groq'], dataClass: 'nas' }), null, 'an explicit cloud-only order cannot bypass the gate')
    setRouterConfig(V1)
    assert.equal(selectNextModel({ deprioritize: ['local'] })?.provider, 'groq', 'v2 off: unchanged')
  } finally {
    setRouterConfig(null)
    console.warn = warn
  }
})
