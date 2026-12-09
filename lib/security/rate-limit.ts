/**
 * Per-user and per-company limits for the search, answer and file routes
 * (gap A9).
 *
 * One bylaws answer can cost about 5 LLM calls, 9 searches and 7 embeddings,
 * so one script (or one stolen session) could drain the provider budget and
 * slow the box for everyone. The assistant chat has its own per-hour limit
 * (lib/assistant/rate-limit.ts).
 *
 * Counters live in Postgres (table RateLimitCounter, prisma/manual/
 * 2026-12-09-rate-limit.sql), so a restart or a deploy does not reset them and
 * several app processes share them. Fixed clock windows (this minute, this
 * hour), one row per key and window, one round trip per request. A refused
 * request is not counted. If the database cannot be reached the request is
 * counted in memory for that process instead (logged), so a database blip
 * neither blocks everyone nor removes the limit.
 */
import { Prisma } from '@prisma/client'

export type LimitBucket = 'rag-answer' | 'rag-search' | 'nas-file' | 'rag-feedback'

interface Rule {
  perMinute: number
  perHour: number
}

// Generous for people, tight for scripts. Override with RATE_LIMIT_<BUCKET>
// as "perMinute,perHour", e.g. RATE_LIMIT_RAG_ANSWER="6,40".
const DEFAULTS: Record<LimitBucket, Rule> = {
  'rag-answer': { perMinute: 6, perHour: 60 },
  'rag-search': { perMinute: 30, perHour: 400 },
  'nas-file': { perMinute: 60, perHour: 1000 },
  'rag-feedback': { perMinute: 20, perHour: 200 },
}

// The whole company together (provider budget). Override with
// RATE_LIMIT_ORG_<BUCKET>. Only answers cost the cloud providers money.
const ORG_DEFAULTS: Partial<Record<LimitBucket, Rule>> = {
  'rag-answer': { perMinute: 40, perHour: 600 },
}

function parseRule(raw: string | undefined): Rule | null {
  if (!raw) return null
  const [m, h] = raw.split(',').map((n) => parseInt(n, 10))
  if (!m || !h || m < 1 || h < 1) return null
  return { perMinute: m, perHour: h }
}

const envName = (bucket: LimitBucket) => bucket.toUpperCase().replace('-', '_')

export function ruleFor(bucket: LimitBucket): Rule {
  return parseRule(process.env[`RATE_LIMIT_${envName(bucket)}`]) ?? DEFAULTS[bucket]
}

export function orgRuleFor(bucket: LimitBucket): Rule | null {
  return parseRule(process.env[`RATE_LIMIT_ORG_${envName(bucket)}`]) ?? ORG_DEFAULTS[bucket] ?? null
}

export interface CounterHit {
  key: string
  /** When the window ends; the row may be deleted after this. */
  expiresAt: number
}

/** Where counters live. `hit` adds one to each key and returns the new counts. */
export interface RateLimitStore {
  hit(keys: readonly CounterHit[]): Promise<number[]>
  /** Take back one from each key (a refused request is not counted). */
  undo(keys: readonly CounterHit[]): Promise<void>
}

export function memoryStore(): RateLimitStore & { clear(): void } {
  const counts = new Map<string, { n: number; expiresAt: number }>()
  const MAX_KEYS = 20_000
  return {
    async hit(keys) {
      if (counts.size >= MAX_KEYS) {
        const now = Date.now()
        for (const [k, v] of counts) if (v.expiresAt < now) counts.delete(k)
        if (counts.size >= MAX_KEYS) counts.clear()
      }
      return keys.map(({ key, expiresAt }) => {
        const c = counts.get(key) ?? { n: 0, expiresAt }
        c.n += 1
        counts.set(key, c)
        return c.n
      })
    },
    async undo(keys) {
      for (const { key } of keys) {
        const c = counts.get(key)
        if (c) c.n = Math.max(0, c.n - 1)
      }
    },
    clear: () => counts.clear(),
  }
}

/** The raw-query part of a Prisma client (so a test can pass its own). */
export interface SqlClient {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>
  $executeRaw(query: Prisma.Sql): Promise<number>
}

export function postgresStore(db: SqlClient, opts: { sweepEvery?: number } = {}): RateLimitStore {
  const sweepEvery = opts.sweepEvery ?? 500
  let calls = 0
  return {
    async hit(keys) {
      const values = Prisma.join(keys.map((k) => Prisma.sql`(${k.key}, 1, ${new Date(k.expiresAt)})`))
      const rows = await db.$queryRaw<Array<{ key: string; count: number }>>(Prisma.sql`
        INSERT INTO "RateLimitCounter" ("key", "count", "expiresAt") VALUES ${values}
        ON CONFLICT ("key") DO UPDATE SET "count" = "RateLimitCounter"."count" + 1
        RETURNING "key", "count"`)
      if (++calls % sweepEvery === 0) {
        db.$executeRaw(Prisma.sql`DELETE FROM "RateLimitCounter" WHERE "expiresAt" < now()`).catch(() => {})
      }
      const byKey = new Map(rows.map((r) => [r.key, Number(r.count)]))
      return keys.map((k) => byKey.get(k.key) ?? 1)
    },
    async undo(keys) {
      const list = Prisma.join(keys.map((k) => k.key))
      await db.$executeRaw(Prisma.sql`
        UPDATE "RateLimitCounter" SET "count" = greatest("count" - 1, 0) WHERE "key" IN (${list})`)
    },
  }
}

let store: RateLimitStore | null = null
const fallback = memoryStore()
let lastFallbackLog = 0

async function defaultStore(): Promise<RateLimitStore> {
  if (store) return store
  if (!process.env.DATABASE_URL) {
    store = fallback
    return store
  }
  const { prisma } = await import('@/lib/db')
  store = postgresStore(prisma)
  return store
}

/** Tests and scripts: use this store (null = back to the default). */
export function setRateLimitStore(s: RateLimitStore | null): void {
  store = s
}

export interface LimitResult {
  allowed: boolean
  retryAfterSeconds: number
}

/** The four counters a request touches: user and company, minute and hour. */
export function counterKeys(userId: string, orgId: string | null, bucket: LimitBucket, now: number): Array<CounterHit & { rule: number; window: 'minute' | 'hour' }> {
  const minute = Math.floor(now / 60_000)
  const hour = Math.floor(now / 3_600_000)
  const r = ruleFor(bucket)
  const keys: Array<CounterHit & { rule: number; window: 'minute' | 'hour' }> = [
    { key: `${bucket}:u:${userId}:m${minute}`, expiresAt: (minute + 1) * 60_000, rule: r.perMinute, window: 'minute' },
    { key: `${bucket}:u:${userId}:h${hour}`, expiresAt: (hour + 1) * 3_600_000, rule: r.perHour, window: 'hour' },
  ]
  const o = orgId ? orgRuleFor(bucket) : null
  if (o && orgId) {
    keys.push(
      { key: `${bucket}:o:${orgId}:m${minute}`, expiresAt: (minute + 1) * 60_000, rule: o.perMinute, window: 'minute' },
      { key: `${bucket}:o:${orgId}:h${hour}`, expiresAt: (hour + 1) * 3_600_000, rule: o.perHour, window: 'hour' },
    )
  }
  return keys
}

/** Count one request for this user (and company) in this bucket; say whether it is allowed. */
export async function takeRateLimit(
  userId: string,
  bucket: LimitBucket,
  now = Date.now(),
  orgId: string | null = null,
): Promise<LimitResult> {
  const keys = counterKeys(userId, orgId, bucket, now)
  const s = await defaultStore()
  let used = s
  let counts: number[]
  try {
    counts = await s.hit(keys)
  } catch (err) {
    if (Date.now() - lastFallbackLog > 60_000) {
      lastFallbackLog = Date.now()
      console.error('[rate-limit] shared counters unavailable, counting in memory', err instanceof Error ? err.message.slice(0, 160) : err)
    }
    used = fallback
    counts = await fallback.hit(keys)
  }
  const over = keys.filter((k, i) => counts[i]! > k.rule)
  if (over.length === 0) return { allowed: true, retryAfterSeconds: 0 }
  await used.undo(keys).catch(() => {})
  const until = Math.max(...over.map((k) => k.expiresAt))
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((until - now) / 1000)) }
}

/** Test helper: empty the in-memory counters and use them. */
export function resetRateLimits(): void {
  fallback.clear()
  store = fallback
}
