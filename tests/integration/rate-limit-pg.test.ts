// Gap A9: the Postgres counter store against a real database (CI migrations
// job, after prisma/manual is applied). Skips unless DATABASE_URL points at a
// local database: it writes and deletes test rows.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'

import { postgresStore, setRateLimitStore, takeRateLimit } from '../../lib/security/rate-limit'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)

test('A9: Postgres store counts across two clients and survives a new client', { skip: !local && 'no local DATABASE_URL' }, async () => {
  const a = new PrismaClient({ datasourceUrl: url })
  const b = new PrismaClient({ datasourceUrl: url })
  const user = `it-${Date.now()}`
  try {
    // Two "processes", alternating, 10 concurrent tries: 6 pass (limit 6/min).
    const sa = postgresStore(a)
    const sb = postgresStore(b)
    const tries = Array.from({ length: 10 }, (_, i) => {
      setRateLimitStore(i % 2 ? sa : sb)
      return takeRateLimit(user, 'rag-answer', 5_000)
    })
    const results = await Promise.all(tries)
    assert.equal(results.filter((r) => r.allowed).length, 6)

    // A third client (a restarted process) still sees the used-up minute.
    const c = new PrismaClient({ datasourceUrl: url })
    setRateLimitStore(postgresStore(c))
    assert.equal((await takeRateLimit(user, 'rag-answer', 5_001)).allowed, false)
    // Refused requests were taken back: the minute row holds 6.
    const rows = await c.$queryRawUnsafe<Array<{ count: number }>>(`SELECT "count" FROM "RateLimitCounter" WHERE "key" = $1`, `rag-answer:u:${user}:m0`)
    assert.equal(Number(rows[0]!.count), 6)
    await c.$disconnect()

    // The sweep removes rows past their window.
    const sweeper = postgresStore(a, { sweepEvery: 1 })
    await sweeper.hit([{ key: `${user}:sweep`, expiresAt: Date.now() + 60_000 }])
    await new Promise((r) => setTimeout(r, 300))
    const left = await a.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM "RateLimitCounter" WHERE "key" LIKE $1 AND "expiresAt" < now()`, `rag-answer:u:${user}:%`)
    assert.equal(left[0]!.n, 0)
  } finally {
    setRateLimitStore(null)
    await a.$executeRawUnsafe(`DELETE FROM "RateLimitCounter" WHERE "key" LIKE $1`, `%${user}%`)
    await a.$disconnect()
    await b.$disconnect()
  }
})
