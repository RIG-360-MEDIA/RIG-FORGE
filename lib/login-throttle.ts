/**
 * Slows down password guessing on /api/auth/login.
 *
 * Counts FAILED sign-ins per account (email) in a sliding window. After
 * MAX_FAILURES in WINDOW_MS the account answers 429 until the oldest failure
 * ages out; a successful sign-in clears the count. In memory, per server
 * instance (Render runs one), which is enough to turn an unlimited online
 * guessing attack into a handful of tries per quarter hour.
 *
 * Keyed by email rather than IP: X-Forwarded-For is set by the client and
 * trivially changed, while an attacker targeting one account cannot change
 * which account they are guessing.
 */
const WINDOW_MS = 15 * 60 * 1000
const MAX_FAILURES = 8
const MAX_KEYS = 10_000

const failures = new Map<string, number[]>()

const keyOf = (email: string) => email.trim().toLowerCase()

function recent(key: string, now: number): number[] {
  const list = (failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS)
  if (list.length) failures.set(key, list)
  else failures.delete(key)
  return list
}

/** Seconds to wait before trying again, or 0 when the account may try now. */
export function loginRetryAfter(email: string, now = Date.now()): number {
  const list = recent(keyOf(email), now)
  if (list.length < MAX_FAILURES) return 0
  return Math.max(1, Math.ceil((list[0] + WINDOW_MS - now) / 1000))
}

export function recordLoginFailure(email: string, now = Date.now()): void {
  const key = keyOf(email)
  const list = recent(key, now)
  list.push(now)
  failures.set(key, list)
  if (failures.size > MAX_KEYS) {
    // Drop the oldest entries so a flood of made-up emails cannot exhaust memory.
    for (const k of failures.keys()) {
      failures.delete(k)
      if (failures.size <= MAX_KEYS * 0.9) break
    }
  }
}

export function clearLoginFailures(email: string): void {
  failures.delete(keyOf(email))
}
