// Plan ST4.02.03: fixed slots and a queue limit for the local host. Requests
// beyond the queue get a 429-shaped error within 1 s, so the router fails over.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ConcurrencyLimiter, QueueFullError, limitedFetch } from '../../lib/llm/concurrency'
import { isRateLimitError } from '../../lib/llm/circuit-breaker'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('10 parallel requests: slots used, queue filled, overflow refused fast with 429', async () => {
  const limiter = new ConcurrencyLimiter({ maxConcurrent: 2, maxQueue: 3 })
  let active = 0
  let peak = 0
  const job = async () => {
    active++
    peak = Math.max(peak, active)
    await sleep(100)
    active--
    return 'done'
  }
  const started = Date.now()
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, () => {
      const t0 = Date.now()
      return limiter.run(job).catch((e: unknown) => {
        throw Object.assign(e as Error, { refusedAfterMs: Date.now() - t0 })
      })
    }),
  )
  const ok = results.filter((r) => r.status === 'fulfilled')
  const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
  assert.equal(peak, 2, 'never more than the slots')
  assert.equal(ok.length, 5, '2 running + 3 queued')
  assert.equal(refused.length, 5)
  for (const r of refused) {
    assert.ok(r.reason instanceof QueueFullError)
    assert.equal((r.reason as QueueFullError).statusCode, 429)
    assert.ok(isRateLimitError(r.reason), 'the router treats it as a rate limit')
    assert.ok((r.reason as unknown as { refusedAfterMs: number }).refusedAfterMs < 1_000, 'overflow 429 within 1 s')
  }
  assert.ok(Date.now() - started < 1_000)
  assert.deepEqual(limiter.stats().active, 0)
  assert.equal(limiter.stats().rejected, 5)
})

test('a queued request that waits past queueTimeoutMs is refused with 429', async () => {
  const limiter = new ConcurrencyLimiter({ maxConcurrent: 1, maxQueue: 5, queueTimeoutMs: 50 })
  const long = limiter.run(() => sleep(300))
  const t0 = Date.now()
  await assert.rejects(limiter.run(async () => 'x'), QueueFullError)
  assert.ok(Date.now() - t0 < 300)
  await long
  assert.equal(limiter.stats().queued, 0)
})

test('a failing job frees its slot', async () => {
  const limiter = new ConcurrencyLimiter({ maxConcurrent: 1, maxQueue: 0 })
  await assert.rejects(limiter.run(async () => { throw new Error('boom') }))
  assert.equal(await limiter.run(async () => 7), 7)
})

test('limitedFetch holds the slot until the streamed body is read, then frees it', async () => {
  const limiter = new ConcurrencyLimiter({ maxConcurrent: 1, maxQueue: 0 })
  const base: typeof fetch = async () => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode('data: hi\n\n')); c.close() },
  }))
  const f = limitedFetch(base, limiter)
  const res = await f('http://local/v1/chat/completions')
  assert.equal(limiter.stats().active, 1, 'slot held while the body streams')
  await assert.rejects(f('http://local/v1/chat/completions'), QueueFullError)
  assert.equal(await res.text(), 'data: hi\n\n')
  assert.equal(limiter.stats().active, 0)
  const again = await f('http://local/v1/chat/completions')
  await again.body?.cancel()
  assert.equal(limiter.stats().active, 0, 'cancel frees the slot too')
})

test('limiter config: 0 slots means no limiter (previous behaviour)', () => {
  assert.throws(() => new ConcurrencyLimiter({ maxConcurrent: 0, maxQueue: 0 }))
  assert.equal(ConcurrencyLimiter.fromEnv({}), null)
  assert.equal(ConcurrencyLimiter.fromEnv({ LOCAL_LLM_MAX_CONCURRENCY: '0' }), null)
  const l = ConcurrencyLimiter.fromEnv({ LOCAL_LLM_MAX_CONCURRENCY: '2', LOCAL_LLM_MAX_QUEUE: '4' })
  assert.deepEqual([l?.stats().maxConcurrent, l?.stats().maxQueue], [2, 4])
  assert.throws(() => ConcurrencyLimiter.fromEnv({ LOCAL_LLM_MAX_CONCURRENCY: 'many' }))
})
