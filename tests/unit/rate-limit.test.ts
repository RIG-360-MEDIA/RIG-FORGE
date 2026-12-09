// Gap A9: per-user and per-company limits on search and answer routes,
// counted in a shared store (Postgres in production; memory here).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  counterKeys,
  memoryStore,
  resetRateLimits,
  setRateLimitStore,
  takeRateLimit,
  type RateLimitStore,
} from '../../lib/security/rate-limit'

test('A9: per-minute limit blocks a burst, then resets the next minute', async () => {
  resetRateLimits()
  const t0 = 1_000_000 // 16 min 40 s
  for (let i = 0; i < 6; i++) assert.equal((await takeRateLimit('u1', 'rag-answer', t0 + i)).allowed, true)
  const blocked = await takeRateLimit('u1', 'rag-answer', t0 + 10)
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.retryAfterSeconds, 20) // the minute ends at 17:00
  assert.equal((await takeRateLimit('u1', 'rag-answer', t0 + 61_000)).allowed, true)
})

test('A9: users and buckets are counted separately', async () => {
  resetRateLimits()
  for (let i = 0; i < 6; i++) await takeRateLimit('u1', 'rag-answer', 5)
  assert.equal((await takeRateLimit('u1', 'rag-answer', 6)).allowed, false)
  assert.equal((await takeRateLimit('u2', 'rag-answer', 6)).allowed, true)
  assert.equal((await takeRateLimit('u1', 'rag-search', 6)).allowed, true)
})

test('A9: per-hour limit holds across minutes; refused requests are not counted', async () => {
  resetRateLimits()
  let allowed = 0
  for (let m = 0; m < 59; m++) {
    // 8 tries a minute: 2 refused by the minute limit, which must not use up the hour.
    for (let i = 0; i < 8; i++) if ((await takeRateLimit('u3', 'rag-answer', m * 60_000 + i)).allowed) allowed++
  }
  assert.equal(allowed, 60)
  const next = await takeRateLimit('u3', 'rag-answer', 59 * 60_000)
  assert.equal(next.allowed, false)
  assert.equal(next.retryAfterSeconds, 60) // the hour ends at 60:00
})

test('A9: a bad override falls back to the defaults', async () => {
  resetRateLimits()
  process.env.RATE_LIMIT_RAG_ANSWER = 'nonsense'
  try {
    for (let i = 0; i < 6; i++) await takeRateLimit('u4', 'rag-answer', 1)
    assert.equal((await takeRateLimit('u4', 'rag-answer', 2)).allowed, false)
  } finally {
    delete process.env.RATE_LIMIT_RAG_ANSWER
  }
})

test('A9: the company limit caps answers across many users', async () => {
  resetRateLimits()
  process.env.RATE_LIMIT_ORG_RAG_ANSWER = '10,100'
  try {
    let allowed = 0
    for (let u = 0; u < 5; u++) {
      for (let i = 0; i < 4; i++) if ((await takeRateLimit(`user${u}`, 'rag-answer', 1000, 'trijya')).allowed) allowed++
    }
    assert.equal(allowed, 10)
    assert.equal((await takeRateLimit('other-co-user', 'rag-answer', 1000, 'rig360')).allowed, true)
    // Searches have no company limit.
    assert.equal(counterKeys('u', 'trijya', 'rag-search', 0).length, 2)
  } finally {
    delete process.env.RATE_LIMIT_ORG_RAG_ANSWER
  }
})

test('A9: two app processes sharing one store share the limit', async () => {
  const shared = memoryStore()
  setRateLimitStore(shared)
  // Simulates two processes: both count against the same store.
  const results = await Promise.all(Array.from({ length: 10 }, () => takeRateLimit('u5', 'rag-answer', 7)))
  assert.equal(results.filter((r) => r.allowed).length, 6)
  setRateLimitStore(null)
})

test('A9: a store failure falls back to memory, still limiting', async () => {
  resetRateLimits()
  const broken: RateLimitStore = {
    hit: async () => { throw new Error('db down') },
    undo: async () => { throw new Error('db down') },
  }
  setRateLimitStore(broken)
  const origError = console.error
  console.error = () => {}
  try {
    const r = []
    for (let i = 0; i < 7; i++) r.push((await takeRateLimit('u6', 'rag-answer', 9)).allowed)
    assert.deepEqual(r, [true, true, true, true, true, true, false])
  } finally {
    console.error = origError
    setRateLimitStore(null)
  }
})

test('A9: keys name the bucket, the who and the clock window', () => {
  const k = counterKeys('u7', 'trijya', 'rag-answer', 3_600_000 + 61_000)
  assert.deepEqual(k.map((x) => x.key), ['rag-answer:u:u7:m61', 'rag-answer:u:u7:h1', 'rag-answer:o:trijya:m61', 'rag-answer:o:trijya:h1'])
  assert.deepEqual(k.map((x) => x.expiresAt), [62 * 60_000, 2 * 3_600_000, 62 * 60_000, 2 * 3_600_000])
})
