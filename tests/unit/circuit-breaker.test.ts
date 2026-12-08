// Gap F14: per-provider circuit breakers, ordered fallback, and the
// retrieval-only answer when every provider is open. Fake providers and a
// fake clock; no network.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { CircuitBreakers, isRateLimitError, isTimeoutError } from '../../lib/llm/circuit-breaker'

function clock(start = 1_000_000) {
  let t = start
  return { now: () => t, advance: (ms: number) => { t += ms } }
}

function breakers(threshold = 3, openMs = 30_000) {
  const c = clock()
  const logs: string[] = []
  const b = new CircuitBreakers({ failureThreshold: threshold, openMs, now: c.now, log: (l) => logs.push(l) })
  return { b, c, logs }
}

test('opens after N consecutive failures, not before; a success resets the count', () => {
  const { b, logs } = breakers(3)
  b.recordFailure('groq'); b.recordFailure('groq')
  assert.equal(b.allow('groq'), true)
  b.recordSuccess('groq')
  b.recordFailure('groq'); b.recordFailure('groq')
  assert.equal(b.isOpen('groq'), false, 'count was reset by the success')
  b.recordFailure('groq')
  assert.equal(b.isOpen('groq'), true)
  assert.equal(b.allow('groq'), false)
  const opened = logs.filter((l) => l.includes('"event":"opened"'))
  assert.equal(opened.length, 1)
  assert.match(opened[0]!, /^\[llm-breaker\] \{/)
})

test('half-open: one probe after the wait; success closes, failure re-opens', () => {
  const { b, c, logs } = breakers(2, 10_000)
  b.recordFailure('gemini'); b.recordFailure('gemini')
  c.advance(9_999)
  assert.equal(b.allow('gemini'), false)
  c.advance(1)
  assert.equal(b.isOpen('gemini'), false, 'wait over: a probe may go')
  assert.equal(b.allow('gemini'), true, 'the probe')
  assert.equal(b.allow('gemini'), false, 'only one probe at a time')
  b.recordFailure('gemini', 'timeout')
  assert.equal(b.isOpen('gemini'), true, 'failed probe re-opens at once')
  assert.equal(b.snapshot().find((s) => s.provider === 'gemini')?.opens, 2)
  c.advance(10_000)
  assert.equal(b.allow('gemini'), true)
  b.recordSuccess('gemini')
  assert.equal(b.isOpen('gemini'), false)
  assert.equal(b.allow('gemini'), true)
  assert.ok(logs.some((l) => l.includes('"event":"closed"')))
  assert.ok(logs.some((l) => l.includes('"event":"half_open_probe"')))
})

test('a probe that never reports back is replaced after another wait', () => {
  const { b, c } = breakers(1, 5_000)
  b.recordFailure('local')
  c.advance(5_000)
  assert.equal(b.allow('local'), true)
  c.advance(4_999)
  assert.equal(b.allow('local'), false)
  c.advance(1)
  assert.equal(b.allow('local'), true, 'stuck probe replaced')
})

test('breakers are per provider; allOpen needs every listed provider open', () => {
  const { b } = breakers(1)
  b.recordFailure('openai')
  assert.equal(b.isOpen('openai'), true)
  assert.equal(b.isOpen('groq'), false)
  assert.equal(b.allOpen(['openai', 'groq']), false)
  b.recordFailure('groq')
  assert.equal(b.allOpen(['openai', 'groq']), true)
  assert.equal(b.allOpen([]), false)
})

test('error classifiers: rate limits are not outages; timeouts are', () => {
  assert.equal(isRateLimitError({ statusCode: 429 }), true)
  assert.equal(isRateLimitError(new Error('Too Many Requests')), true)
  assert.equal(isRateLimitError(new Error('502 bad gateway')), false)
  const abort = new Error('The operation was aborted due to timeout'); abort.name = 'TimeoutError'
  assert.equal(isTimeoutError(abort), true)
  assert.equal(isTimeoutError(new Error('invalid api key')), false)
})

test('rejects nonsense settings', () => {
  assert.throws(() => new CircuitBreakers({ failureThreshold: 0, openMs: 10 }))
  assert.throws(() => new CircuitBreakers({ failureThreshold: 1, openMs: 0 }))
})

/**
 * The fallback the answer path relies on, with fake providers: try in order,
 * skip open breakers, and end in the retrieval-only answer when none answers.
 */
async function answerWithFallback(
  order: string[],
  b: CircuitBreakers,
  call: (p: string) => Promise<string>,
  retrievalOnly: () => string,
): Promise<{ text: string; provider: string | null; tried: string[] }> {
  const tried: string[] = []
  for (const p of order) {
    if (!b.allow(p)) continue
    tried.push(p)
    try {
      const text = await call(p)
      b.recordSuccess(p)
      return { text, provider: p, tried }
    } catch (e) {
      b.recordFailure(p, e instanceof Error ? e.message : String(e))
    }
  }
  return { text: retrievalOnly(), provider: null, tried }
}

test('fault injection: ordered fallback, then retrieval-only, then recovery', async () => {
  const { b, c } = breakers(2, 30_000)
  const down = new Set(['openai', 'groq'])
  const calls: string[] = []
  const call = async (p: string) => {
    calls.push(p)
    if (down.has(p)) throw new Error(`${p} 503`)
    return `answer from ${p}`
  }
  const order = ['openai', 'groq', 'gemini']
  const only = () => 'RETRIEVAL_ONLY'

  // openai and groq fail; gemini answers.
  let r = await answerWithFallback(order, b, call, only)
  assert.equal(r.provider, 'gemini')
  r = await answerWithFallback(order, b, call, only)
  assert.equal(r.provider, 'gemini')
  // Both failing providers are now open: no more requests are sent to them.
  calls.length = 0
  r = await answerWithFallback(order, b, call, only)
  assert.deepEqual(calls, ['gemini'])

  // Gemini goes down too: two failures open it, then retrieval-only with no calls.
  down.add('gemini')
  await answerWithFallback(order, b, call, only)
  await answerWithFallback(order, b, call, only)
  calls.length = 0
  r = await answerWithFallback(order, b, call, only)
  assert.equal(r.text, 'RETRIEVAL_ONLY')
  assert.equal(r.provider, null)
  assert.deepEqual(calls, [], 'every breaker open: no request waits on a dead provider')
  assert.equal(b.allOpen(order), true)

  // Recovery: openai comes back; after the wait its probe succeeds and it serves again.
  down.delete('openai')
  c.advance(30_000)
  r = await answerWithFallback(order, b, call, only)
  assert.equal(r.provider, 'openai')
  assert.equal(b.isOpen('openai'), false)
})
