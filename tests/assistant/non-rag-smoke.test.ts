// Non-RAG assistant smoke suite (plan 14-P4 ST4.03.03 TEST, TH-15(e), RT3-16,
// RISK-83): the non-RAG features (Gmail, Drive, WhatsApp, tasks, standup,
// daily log, plus chat, GitHub, Meet and proposals) still answer through their
// own data-class policy's providers, and ASSISTANT_PROVIDER_ORDER is unchanged,
// whatever the B2 answer flags and the kill-switch do. Stubs only: provider keys
// are fakes, no network call is made (the model object is built, never called).
//
// Checked through the real selection (lib/llm/provider.ts selectNextModel) and
// the real, override-aware router config (getRouterConfig), in four states:
// today (all off), the B2 bundle (router v2 on, 27B-first answer chain, B2
// switches on, 120 s timeouts), the B2 bundle with the kill-switch B0 preset,
// and a single B2 flag turned off by the kill-switch.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { FLAG_DEFINITIONS } from '../../lib/config/flags'
import { b0Preset } from '../../lib/config/kill-switch'
import { OverrideCache, setProcessOverrideCache } from '../../lib/config/overrides'
import { gatedOrder, type DataClass } from '../../lib/llm/egress'
import { getRouterConfig, resetRouterConfig } from '../../lib/llm/router-config'

/** Each non-RAG feature, the file that calls the model, and its data class (PR #74). */
const FEATURES: Array<{ feature: string; file: string; cls: DataClass }> = [
  { feature: 'Gmail assist', file: 'app/api/google/gmail/assist/route.ts', cls: 'assistant_gmail' },
  { feature: 'WhatsApp', file: 'lib/assistant/whatsapp-handler.ts', cls: 'assistant_whatsapp' },
  { feature: 'standup digest', file: 'lib/assistant/standup-digest.ts', cls: 'assistant_standup' },
  { feature: 'daily-log draft', file: 'lib/assistant/daily-log-draft.ts', cls: 'assistant_daily_log' },
  { feature: 'Forgie chat', file: 'lib/chat/forgie.ts', cls: 'assistant_chat' },
  { feature: 'GitHub assist', file: 'app/api/github/assist/route.ts', cls: 'assistant_github' },
  { feature: 'Meet scheduling', file: 'app/api/google/meet/schedule/route.ts', cls: 'assistant_meet' },
  { feature: 'proposals', file: 'lib/proposals.ts', cls: 'assistant_proposals' },
]
/** Classes with no single call site of their own today (tools inside the chat); their policy must still hold. */
const TOOL_CLASSES: DataClass[] = ['assistant_drive', 'assistant_tasks']

const TODAY_ORDER = ['openai', 'local', 'groq', 'gemini', 'cerebras']

const B2_BUNDLE_ENV: Record<string, string> = {
  LLM_ROUTER_V2: '1',
  ANSWER_PROVIDER_ORDER: 'local,openai,groq,gemini,cerebras',
  RAG_ANSWER_LOCAL_FIRST: 'true',
  RAG_CROSSCHECK_SAME_PROVIDER: '1',
  RAG_VERIFY_V2: '1',
  RAG_ANSWER_MODES: '1',
  RAG_CALCULATOR: '1',
  LOCAL_LLM_TIMEOUT_MS: '120000',
  ASSISTANT_REQUEST_TIMEOUT_MS: '120000',
}

const STUB_ENV: Record<string, string> = {
  ASSISTANT_ENABLED: 'true',
  OPENAI_API_KEYS: 'stub-openai',
  GROQ_API_KEYS: 'stub-groq',
  LOCAL_LLM_BASE_URL: 'http://127.0.0.1:9/v1',
  FORGE_KILL_SWITCH: '1',
}

async function inState(env: Record<string, string>, overrides: Record<string, string>, fn: () => Promise<void> | void): Promise<void> {
  const all = { ...STUB_ENV, ...env }
  const saved = new Map(Object.keys(all).map((k) => [k, process.env[k]]))
  for (const [k, v] of Object.entries(all)) process.env[k] = v
  const cache = new OverrideCache(async () => ({ ...overrides }), 60_000, () => true)
  setProcessOverrideCache(cache)
  await cache.get(Date.now())
  resetRouterConfig()
  const warn = console.warn
  console.warn = () => {}
  try {
    await fn()
  } finally {
    console.warn = warn
    setProcessOverrideCache(null)
    resetRouterConfig()
    for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
}

async function assertNonRagUnchanged(state: string): Promise<void> {
  const { selectNextModel, getProviderOrder } = await import('../../lib/llm/provider')
  const cfg = getRouterConfig()
  assert.deepEqual(cfg.assistantOrder, TODAY_ORDER, `${state}: ASSISTANT_PROVIDER_ORDER unchanged`)
  assert.deepEqual(getProviderOrder(), TODAY_ORDER, `${state}: the order non-RAG calls use is unchanged`)
  for (const { feature, cls } of FEATURES) {
    // The class policy admits the whole assistant order (any_but_free; no member is recorded free).
    assert.deepEqual(gatedOrder(TODAY_ORDER as never, cls, cfg), TODAY_ORDER, `${state}: ${feature} (${cls}) policy keeps the order`)
    const picked = selectNextModel({ dataClass: cls })
    assert.ok(picked, `${state}: ${feature} still gets a model`)
    assert.equal(picked.provider, 'openai', `${state}: ${feature} answers from the first member, as today`)
    // A failed first member: the feature fails over in its own order (local next), not to the RAG chain.
    assert.equal(selectNextModel({ dataClass: cls, exclude: ['openai'] })?.provider, 'local', `${state}: ${feature} failover order`)
  }
  for (const cls of TOOL_CLASSES) assert.deepEqual(gatedOrder(TODAY_ORDER as never, cls, cfg), TODAY_ORDER, `${state}: ${cls} policy keeps the order`)
}

test('each non-RAG feature names its own data class at its model call (stub check of the wiring)', () => {
  for (const { feature, file, cls } of FEATURES) {
    assert.match(readFileSync(file, 'utf8'), new RegExp(`dataClass:\\s*'${cls}'`), `${feature}: ${file} must pass dataClass '${cls}'`)
  }
})

test('today (all B2 flags off): non-RAG features answer through their own order', async () => {
  await inState({}, {}, () => assertNonRagUnchanged('today'))
})

test('B2 bundle on (router v2, 27B-first answer chain, B2 switches, 120 s timeouts): non-RAG features unchanged', async () => {
  await inState(B2_BUNDLE_ENV, {}, async () => {
    assert.equal(getRouterConfig().routerV2, true)
    assert.deepEqual(getRouterConfig().answerOrder, ['local', 'openai', 'groq', 'gemini', 'cerebras'], 'only the RAG answer chain moves')
    await assertNonRagUnchanged('B2 bundle')
  })
})

test('B2 bundle with the kill-switch B0 preset: router v2 off again, non-RAG features unchanged', async () => {
  await inState(B2_BUNDLE_ENV, b0Preset(FLAG_DEFINITIONS), async () => {
    assert.equal(getRouterConfig().routerV2, false, 'B0 preset turns router v2 off with no restart')
    await assertNonRagUnchanged('B2 + B0 preset')
  })
})

test('B2 bundle with one B2 flag turned off by the kill-switch: non-RAG features unchanged', async () => {
  for (const name of ['LLM_ROUTER_V2', 'RAG_ANSWER_LOCAL_FIRST', 'RAG_CROSSCHECK_SAME_PROVIDER', 'RAG_ANSWER_MODES']) {
    await inState(B2_BUNDLE_ENV, { [name]: String(FLAG_DEFINITIONS[name]?.offValue ?? '0') }, () => assertNonRagUnchanged(`B2 with ${name} off`))
  }
})
