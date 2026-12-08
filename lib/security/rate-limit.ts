/**
 * Per-user limits for the search, answer and file routes (gap A9).
 *
 * One bylaws answer can cost about 5 LLM calls, 9 searches and 7 embeddings,
 * and the routes had no limit, so one script (or one stolen session) could
 * drain the provider budget and slow the box for everyone. The assistant chat
 * already has its own per-hour limit (lib/assistant/rate-limit.ts).
 *
 * Fixed windows kept in memory: the app runs as one process on Render, so a
 * shared store is not needed yet. When it runs as several processes, move the
 * counters to Postgres or Redis behind this same function.
 */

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

function ruleFor(bucket: LimitBucket): Rule {
  const raw = process.env[`RATE_LIMIT_${bucket.toUpperCase().replace('-', '_')}`]
  if (!raw) return DEFAULTS[bucket]
  const [m, h] = raw.split(',').map((n) => parseInt(n, 10))
  if (!m || !h || m < 1 || h < 1) return DEFAULTS[bucket]
  return { perMinute: m, perHour: h }
}

interface Counter {
  minuteStart: number
  minute: number
  hourStart: number
  hour: number
}

const counters = new Map<string, Counter>()
const MAX_KEYS = 20_000

export interface LimitResult {
  allowed: boolean
  retryAfterSeconds: number
}

/** Count one request for this user in this bucket and say whether it is allowed. */
export function takeRateLimit(userId: string, bucket: LimitBucket, now = Date.now()): LimitResult {
  const rule = ruleFor(bucket)
  const key = `${bucket}:${userId}`
  let c = counters.get(key)
  if (!c) {
    if (counters.size >= MAX_KEYS) counters.clear()
    c = { minuteStart: now, minute: 0, hourStart: now, hour: 0 }
    counters.set(key, c)
  }
  if (now - c.minuteStart >= 60_000) {
    c.minuteStart = now
    c.minute = 0
  }
  if (now - c.hourStart >= 3_600_000) {
    c.hourStart = now
    c.hour = 0
  }
  if (c.minute >= rule.perMinute) {
    return { allowed: false, retryAfterSeconds: Math.ceil((c.minuteStart + 60_000 - now) / 1000) }
  }
  if (c.hour >= rule.perHour) {
    return { allowed: false, retryAfterSeconds: Math.ceil((c.hourStart + 3_600_000 - now) / 1000) }
  }
  c.minute += 1
  c.hour += 1
  return { allowed: true, retryAfterSeconds: 0 }
}

/** Test helper. */
export function resetRateLimits(): void {
  counters.clear()
}
