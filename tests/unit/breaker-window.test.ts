// Plan ST4.03.01: breaker opens after 3 failures within the window (60 s) and
// at once on a provider-wide rate limit; without a window it behaves as before.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { CircuitBreakers } from '../../lib/llm/circuit-breaker'

function make(windowMs: number | null) {
  const clock = { t: 0 }
  const b = new CircuitBreakers({ failureThreshold: 3, openMs: 120_000, windowMs, now: () => clock.t, log: () => {} })
  return { b, clock }
}

test('three failures inside the window open the breaker', () => {
  const { b, clock } = make(60_000)
  for (let i = 0; i < 3; i++) { b.recordFailure('groq', '502'); clock.t += 10_000 }
  assert.equal(b.isOpen('groq'), true)
})

test('failures spread wider than the window do not open it', () => {
  const { b, clock } = make(60_000)
  for (let i = 0; i < 3; i++) { b.recordFailure('groq', '502'); clock.t += 61_000 }
  assert.equal(b.isOpen('groq'), false)
})

test('without a window, consecutive failures open it however far apart (previous behaviour)', () => {
  const { b, clock } = make(null)
  for (let i = 0; i < 3; i++) { b.recordFailure('groq', '502'); clock.t += 600_000 }
  assert.equal(b.snapshot()[0]?.opens, 1)
})

test('a provider-wide rate limit opens at once; the probe after openMs can close it', () => {
  const { b, clock } = make(60_000)
  b.recordRateLimit('openai')
  assert.equal(b.isOpen('openai'), true)
  clock.t += 120_001
  assert.equal(b.allow('openai'), true)
  b.recordSuccess('openai')
  assert.equal(b.snapshot()[0]?.state, 'closed')
})
