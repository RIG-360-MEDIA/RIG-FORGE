/**
 * Call limit for the secret-protected health checks (/api/health/search,
 * /providers, /recall). They embed questions and call provider APIs, so even
 * a leaked CRON_SECRET must not turn them into a load or quota drain. Checked
 * after the secret, so unauthenticated callers cannot use up the monitor's
 * allowance. In memory, per process (a restart resets it, which is fine for
 * a guard this coarse).
 */
import { NextResponse } from 'next/server'

const WINDOW_MS = 60_000
/** Calls per minute per check: the monitors need about one an hour. */
export const HEALTH_CALLS_PER_MINUTE = 4

const calls = new Map<string, number[]>()

export function takeHealthCall(check: string, now: number = Date.now()): boolean {
  const recent = (calls.get(check) ?? []).filter((t) => now - t < WINDOW_MS)
  if (recent.length >= HEALTH_CALLS_PER_MINUTE) {
    calls.set(check, recent)
    return false
  }
  calls.set(check, [...recent, now])
  return true
}

/** A 429 response when the check is over its limit, else null. */
export function healthLimitResponse(check: string): NextResponse | null {
  return takeHealthCall(check)
    ? null
    : NextResponse.json({ ok: false, error: 'Too many health checks; try again in a minute' }, { status: 429, headers: { 'Retry-After': '60' } })
}
