// Gap A9: per-user limits on search and answer routes.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { resetRateLimits, takeRateLimit } from '../../lib/security/rate-limit'

test('A9: per-minute limit blocks a burst, then resets after a minute', () => {
  resetRateLimits()
  const t0 = 1_000_000
  for (let i = 0; i < 6; i++) assert.equal(takeRateLimit('u1', 'rag-answer', t0 + i).allowed, true)
  const blocked = takeRateLimit('u1', 'rag-answer', t0 + 10)
  assert.equal(blocked.allowed, false)
  assert.ok(blocked.retryAfterSeconds > 0 && blocked.retryAfterSeconds <= 60)
  assert.equal(takeRateLimit('u1', 'rag-answer', t0 + 61_000).allowed, true)
})

test('A9: users and buckets are counted separately', () => {
  resetRateLimits()
  for (let i = 0; i < 6; i++) takeRateLimit('u1', 'rag-answer', 5)
  assert.equal(takeRateLimit('u1', 'rag-answer', 6).allowed, false)
  assert.equal(takeRateLimit('u2', 'rag-answer', 6).allowed, true)
  assert.equal(takeRateLimit('u1', 'rag-search', 6).allowed, true)
})

test('A9: per-hour limit holds across minutes', () => {
  resetRateLimits()
  let allowed = 0
  for (let m = 0; m < 59; m++) {
    for (let i = 0; i < 6; i++) if (takeRateLimit('u3', 'rag-answer', m * 60_000 + i).allowed) allowed++
  }
  assert.equal(allowed, 60)
})

test('A9: a bad override falls back to the defaults', () => {
  resetRateLimits()
  process.env.RATE_LIMIT_RAG_ANSWER = 'nonsense'
  for (let i = 0; i < 6; i++) takeRateLimit('u4', 'rag-answer', 1)
  assert.equal(takeRateLimit('u4', 'rag-answer', 2).allowed, false)
  delete process.env.RATE_LIMIT_RAG_ANSWER
})
