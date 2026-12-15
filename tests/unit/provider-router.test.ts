// Plan ST4.03.01 / ST4.03.02: router v2 for RAG answer calls. Ordered failover
// with breakers, first-token timeout, no partial text from a failed provider,
// at most one hop mid-answer, "sources only" when nothing answers, provider and
// dated model id recorded per answer. Models are AI SDK mock models, so the
// real streamText path runs; only provider selection is a stand-in.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { simulateReadableStream, type LanguageModel, type ModelMessage } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'

import { CircuitBreakers } from '../../lib/llm/circuit-breaker'
import { routeAnswer, type RouterDeps } from '../../lib/llm/router'
import { buildRouterConfig, type ProviderName, type RouterConfig } from '../../lib/llm/router-config'

const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
}

type Chunk = Record<string, unknown>
const textChunks = (text: string): Chunk[] => [
  { type: 'stream-start', warnings: [] },
  { type: 'text-start', id: 't' },
  { type: 'text-delta', id: 't', delta: text },
  { type: 'text-end', id: 't' },
  { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: USAGE },
]

function streamModel(chunks: Chunk[], initialDelayInMs: number | null = null): MockLanguageModelV3 {
  return new MockLanguageModelV3({
    doStream: async () => ({ stream: simulateReadableStream({ chunks, initialDelayInMs, chunkDelayInMs: null }) as never }),
  })
}
const okModel = (text: string) => streamModel(textChunks(text))
/** A provider that answers only after `delayMs`; like fetch, it gives up when the call is aborted. */
const slowModel = (text: string, delayMs: number) => new MockLanguageModelV3({
  doStream: async ({ abortSignal }) => {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, delayMs)
      abortSignal?.addEventListener('abort', () => { clearTimeout(timer); reject(abortSignal.reason ?? new Error('aborted')) }, { once: true })
    })
    return { stream: simulateReadableStream({ chunks: textChunks(text), initialDelayInMs: null, chunkDelayInMs: null }) as never }
  },
})
const throwingModel = (err: Error) => new MockLanguageModelV3({ doStream: async () => { throw err } })
const partialThenError = (text: string) => streamModel([
  { type: 'stream-start', warnings: [] },
  { type: 'text-start', id: 't' },
  { type: 'text-delta', id: 't', delta: text },
  { type: 'error', error: new Error('upstream connection reset') },
])
const httpError = (status: number, message: string) => Object.assign(new Error(message), { statusCode: status })

interface Harness {
  deps: RouterDeps
  breakers: CircuitBreakers
  logs: string[]
  clock: { t: number }
  /** Simulates the key cooldown window passing between answers. */
  coolDownOver: () => void
}

function harness(models: Partial<Record<ProviderName, MockLanguageModelV3>>, cfgFlags: Record<string, unknown> = {}): Harness {
  const clock = { t: 1_000_000 }
  const breakers = new CircuitBreakers({ failureThreshold: 3, openMs: 120_000, now: () => clock.t, log: () => {} })
  const flags: Record<string, unknown> = {
    LLM_ROUTER_V2: 'true',
    ANSWER_PROVIDER_ORDER: 'openai,groq,local',
    OPENAI_MODEL: 'gpt-6-luna-2026-10-01',
    GROQ_MODEL: 'openai/gpt-oss-120b',
    LLM_PROVIDER_TERMS: {
      openai: { tier: 'paid', noTraining: true },
      groq: { tier: 'paid', noTraining: true, undatedReason: 'Groq offers no dated ids' },
    },
    LLM_FIRST_TOKEN_TIMEOUT_MS_CLOUD: 1_000,
    LLM_FIRST_TOKEN_TIMEOUT_MS_LOCAL: 1_000,
    ...cfgFlags,
  }
  const env = Object.fromEntries(Object.entries(flags).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]))
  // every call site classed in this harness, so LLM_ROUTER_V2 may be on (RT-B-08)
  const cfg: RouterConfig = buildRouterConfig(env, { unclassed: {} })
  const cooled = new Set<ProviderName>()
  const logs: string[] = []
  const deps: RouterDeps = {
    enabled: () => true,
    select: (o) => {
      for (const p of o?.order ?? []) {
        const model = models[p]
        if (!model || cooled.has(p) || o?.exclude?.includes(p)) continue
        if (breakers.isOpen(p) || !breakers.allow(p)) continue
        return { model: model as unknown as LanguageModel, provider: p, modelName: cfg.models[p], apiKey: `key-${p}` }
      }
      return null
    },
    availableKeys: (p) => (cooled.has(p) ? 0 : 1),
    reportRateLimit: (p) => { cooled.add(p) },
    reportProviderExhausted: (p) => { cooled.add(p) },
    breakers,
    config: () => cfg,
    log: (line) => { logs.push(line) },
  }
  return { deps, breakers, logs, clock, coolDownOver: () => cooled.clear() }
}

const MESSAGES: ModelMessage[] = [
  { role: 'system', content: 'Answer from the passages only.' },
  { role: 'user', content: 'What is the FAR for a 150 sq m plot?' },
]

async function answer(h: Harness, dataClass: Parameters<typeof routeAnswer>[1]['dataClass'] = 'bylaws') {
  const emitted: string[] = []
  const result = await routeAnswer(MESSAGES, { dataClass }, (d) => emitted.push(d), h.deps)
  return { result, emitted }
}

test('502 three times opens the breaker; the fourth answer does not call that provider', async () => {
  const bad = throwingModel(httpError(502, 'Bad Gateway'))
  const good = okModel('FAR is 1.75 [1].')
  const h = harness({ openai: bad, groq: good })
  for (let i = 0; i < 3; i++) {
    const { result } = await answer(h)
    assert.equal(result.meta?.provider, 'groq')
    h.coolDownOver()
  }
  assert.equal(h.breakers.isOpen('openai'), true)
  const callsBefore = bad.doStreamCalls.length
  const { result } = await answer(h)
  assert.equal(result.meta?.provider, 'groq')
  assert.equal(bad.doStreamCalls.length, callsBefore, 'open breaker: no request sent')
})

test('429 with no key left opens the breaker at once', async () => {
  const h = harness({ openai: throwingModel(httpError(429, 'Too Many Requests')), groq: okModel('ok [1]') })
  const { result } = await answer(h)
  assert.equal(result.meta?.provider, 'groq')
  assert.equal(result.attempts[0]?.outcome, 'rate_limited')
  assert.equal(h.breakers.isOpen('openai'), true)
})

test('half-open probe that succeeds closes the breaker', async () => {
  const h = harness({ openai: okModel('back [1]'), groq: okModel('groq [1]') })
  for (let i = 0; i < 3; i++) h.breakers.recordFailure('openai', 'outage')
  assert.equal(h.breakers.isOpen('openai'), true)
  h.clock.t += 120_001
  const { result } = await answer(h)
  assert.equal(result.meta?.provider, 'openai')
  assert.equal(h.breakers.snapshot().find((b) => b.provider === 'openai')?.state, 'closed')
})

test('a slow first token fails over to the next provider', async () => {
  const h = harness({ openai: slowModel('too late', 600), groq: okModel('fast [1]') }, { LLM_FIRST_TOKEN_TIMEOUT_MS_CLOUD: 50 })
  const t0 = Date.now()
  const { result, emitted } = await answer(h)
  assert.equal(result.meta?.provider, 'groq')
  assert.equal(result.attempts[0]?.outcome, 'first_token_timeout')
  assert.deepEqual(emitted, ['fast [1]'])
  assert.ok(Date.now() - t0 < 600, 'did not wait for the slow provider')
})

test('partial stream then error: the user sees only the failover answer', async () => {
  const h = harness({ openai: partialThenError('FAR is 9.9 and'), groq: okModel('FAR is 1.75 [1].') })
  const { result, emitted } = await answer(h)
  assert.deepEqual(emitted, ['FAR is 1.75 [1].'])
  assert.equal(result.text, 'FAR is 1.75 [1].')
  assert.equal(result.attempts[0]?.afterText, true)
  assert.ok(!result.text.includes('9.9'))
})

test('at most one failover hop after a failure mid-answer', async () => {
  const local = okModel('local answer [1]')
  const h = harness({ openai: partialThenError('half'), groq: partialThenError('other half'), local })
  const { result, emitted } = await answer(h)
  assert.equal(result.degraded, 'sources_only')
  assert.deepEqual(emitted, [])
  assert.equal(local.doStreamCalls.length, 0)
  assert.equal(result.attempts.length, 2)
})

test('every provider fails: sources only, no model text, nothing emitted', async () => {
  const h = harness({
    openai: throwingModel(httpError(500, 'Internal')),
    groq: throwingModel(httpError(503, 'Unavailable')),
    local: okModel(''),
  })
  const { result, emitted } = await answer(h)
  assert.equal(result.degraded, 'sources_only')
  assert.equal(result.text, '')
  assert.equal(result.meta, null)
  assert.deepEqual(emitted, [])
  assert.deepEqual(result.attempts.map((a) => a.outcome), ['error', 'error', 'empty'])
  assert.match(h.logs.at(-1) ?? '', /"degraded":"sources_only"/)
})

test('NAS class: only the local host is tried even when a cloud provider is first', async () => {
  const cloud = okModel('cloud')
  const h = harness({ openai: cloud, groq: cloud, local: okModel('local [1]') })
  const { result } = await answer(h, 'nas')
  assert.equal(result.meta?.provider, 'local')
  assert.equal(cloud.doStreamCalls.length, 0)
  assert.equal(result.policy, 'local_only')
})

test('no class given: treated as NAS (fail closed)', async () => {
  const cloud = okModel('cloud')
  const h = harness({ openai: cloud, local: okModel('local [1]') })
  const result = await routeAnswer(MESSAGES, {}, () => {}, h.deps)
  assert.equal(result.meta?.provider, 'local')
  assert.equal(result.failClosed, true)
  assert.equal(cloud.doStreamCalls.length, 0)
})

test('provider and dated model id recorded per answer; the log carries no prompt text', async () => {
  const h = harness({ openai: okModel('FAR is 1.75 [1].') })
  const { result } = await answer(h)
  assert.equal(result.meta?.provider, 'openai')
  assert.equal(result.meta?.model, 'gpt-6-luna-2026-10-01')
  const line = h.logs.at(-1) ?? ''
  assert.match(line, /^\[llm-route\] /)
  const logged = JSON.parse(line.replace('[llm-route] ', '')) as { provider: string; model: string; classes: string[] }
  assert.deepEqual([logged.provider, logged.model, logged.classes], ['openai', 'gpt-6-luna-2026-10-01', ['bylaws']])
  assert.ok(!line.includes('150 sq m') && !line.includes('FAR is'), 'no question or answer text in the log')
  assert.ok(!line.includes('key-openai'), 'no key in the log')
})

test('the failover provider gets the same conversation (slot state from turn 1 survives)', async () => {
  const first = throwingModel(httpError(502, 'Bad Gateway'))
  const second = okModel('For a 150 sq m plot in Uttarakhand the FAR is 1.75 [1].')
  const h = harness({ openai: first, groq: second })
  const convo: ModelMessage[] = [
    { role: 'system', content: 'Answer from the passages only.' },
    { role: 'user', content: 'What is the FAR?' },
    { role: 'assistant', content: 'Which state is the plot in?' },
    { role: 'user', content: 'Uttarakhand, 150 sq m.' },
  ]
  const result = await routeAnswer(convo, { dataClass: 'bylaws' }, () => {}, h.deps)
  assert.equal(result.meta?.provider, 'groq')
  assert.deepEqual(second.doStreamCalls[0]?.prompt, first.doStreamCalls[0]?.prompt)
  assert.match(JSON.stringify(second.doStreamCalls[0]?.prompt), /Which state is the plot in\?/)
})

test('assistant disabled: sources only without a request', async () => {
  const model = okModel('x')
  const h = harness({ openai: model })
  h.deps.enabled = () => false
  const { result } = await answer(h)
  assert.equal(result.degraded, 'sources_only')
  assert.equal(model.doStreamCalls.length, 0)
})
