/**
 * Live reads for /api/config-status (ST0.02.05 HOW b): each remote read has a
 * 2 s timeout; a miss reports "unknown" with the last value seen and its age.
 * "unknown" is an availability event, never a configuration change (RT4-11):
 * the last-known hashes keep using the last-seen values.
 *
 * The last-seen store is in memory (per server process); after a restart a
 * service that does not answer shows "unknown" with no last-seen value.
 */

export const REMOTE_TIMEOUT_MS = 2000
/** A last-seen value older than this is reported as stale (06 section 1). */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000

export type FetchJson = (url: string, init: { headers: Record<string, string>; timeoutMs: number }) => Promise<unknown>

/** GET a JSON body with a hard timeout; throws on timeout, network error, non-2xx or bad JSON. */
export const fetchJson: FetchJson = async (url, { headers, timeoutMs }) => {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

export interface LastSeen<T> {
  value: T
  at: string
  ageSeconds: number
  stale: boolean
}

export type Observed<T> =
  | { status: 'ok'; value: T; at: string }
  | { status: 'unknown'; reason: string; lastSeen: LastSeen<T> | null }

export class LastSeenStore {
  private readonly seen = new Map<string, { value: unknown; at: number }>()

  record(key: string, value: unknown, now: number): void {
    this.seen.set(key, { value, at: now })
  }

  get<T>(key: string, now: number): LastSeen<T> | null {
    const s = this.seen.get(key)
    if (!s) return null
    const age = Math.max(0, now - s.at)
    return { value: s.value as T, at: new Date(s.at).toISOString(), ageSeconds: Math.round(age / 1000), stale: age > STALE_AFTER_MS }
  }
}

/** The process-wide store used by the route. */
export const lastSeenStore = new LastSeenStore()

/** Short, non-sensitive reason text (never the URL, never a body). */
export function reasonOf(err: unknown): string {
  const e = err as { name?: string; message?: string }
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'timeout'
  if (typeof e?.message === 'string' && /^HTTP \d{3}$/.test(e.message)) return e.message
  if (e?.message === 'invalid body' || (typeof e?.message === 'string' && e.message.startsWith('not configured'))) return e.message
  return 'unreachable'
}

/**
 * Runs a read; on success records and returns the value, on any failure
 * returns "unknown" with the last-seen value. Never throws.
 */
export async function observe<T>(
  key: string,
  read: () => Promise<T>,
  store: LastSeenStore,
  now: () => number,
): Promise<Observed<T>> {
  try {
    const value = await read()
    const at = now()
    store.record(key, value, at)
    return { status: 'ok', value, at: new Date(at).toISOString() }
  } catch (err) {
    return { status: 'unknown', reason: reasonOf(err), lastSeen: store.get<T>(key, now()) }
  }
}

/** The value to use for a last-known hash: live if ok, else last seen, else null. */
export function knownValue<T>(o: Observed<T>): T | null {
  if (o.status === 'ok') return o.value
  return o.lastSeen ? o.lastSeen.value : null
}
