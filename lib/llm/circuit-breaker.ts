/**
 * Per-provider circuit breakers (gap F14).
 *
 * Key cooldowns (lib/llm/provider.ts) handle one rate-limited key. A breaker
 * handles a provider that is DOWN: after `failureThreshold` consecutive
 * failures or timeouts it opens and the provider is skipped for `openMs`;
 * then one probe request is let through (half-open). The probe's success
 * closes the breaker, its failure opens it again. While every provider is
 * open, callers degrade instead of waiting on timeouts: the document answer
 * path shows the retrieved passages with citations (lib/rag/retrieval-only.ts).
 *
 * Pattern: Nygard, "Release It!" (2nd ed., ch. 5, Circuit Breaker); the same
 * closed / open / half-open states as resilience4j and Polly.
 *
 * Every state change is logged as one JSON line ("[llm-breaker]") so the
 * open/close history can be read from the Render logs.
 */

import { getRouterConfig } from './router-config'

export type BreakerState = 'closed' | 'open' | 'half_open'

export interface BreakerOptions {
  /** Consecutive failures that open the breaker. */
  failureThreshold: number
  /** How long an open breaker refuses requests before one probe, in ms. */
  openMs: number
  /**
   * Failures count towards the threshold only while each follows the last
   * within this many ms (plan S4.03: 3 in 60 s). Unset = no window (as before).
   */
  windowMs?: number | null
  /** Clock, injectable for tests. */
  now?: () => number
  /** Where state changes are reported; console by default. */
  log?: (line: string) => void
}

interface ProviderBreaker {
  state: BreakerState
  consecutiveFailures: number
  openedAt: number
  probeInFlight: boolean
  probeStartedAt: number
  lastFailureAt: number
  opens: number
  failures: number
  successes: number
  rejected: number
}

export interface BreakerSnapshot {
  provider: string
  state: BreakerState
  consecutiveFailures: number
  opens: number
  failures: number
  successes: number
  rejected: number
  /** When an open breaker next lets a probe through (epoch ms); null when not open. */
  retryAt: number | null
}

export class CircuitBreakers {
  private readonly breakers = new Map<string, ProviderBreaker>()
  private readonly opts: Required<Omit<BreakerOptions, 'windowMs'>> & { windowMs: number | null }

  constructor(opts: BreakerOptions) {
    if (!(opts.failureThreshold >= 1)) throw new Error('failureThreshold must be at least 1')
    if (!(opts.openMs > 0)) throw new Error('openMs must be positive')
    this.opts = {
      failureThreshold: opts.failureThreshold,
      openMs: opts.openMs,
      windowMs: opts.windowMs && opts.windowMs > 0 ? opts.windowMs : null,
      now: opts.now ?? Date.now,
      log: opts.log ?? ((line) => console.warn(line)),
    }
  }

  private get(provider: string): ProviderBreaker {
    let b = this.breakers.get(provider)
    if (!b) {
      b = { state: 'closed', consecutiveFailures: 0, openedAt: 0, probeInFlight: false, probeStartedAt: 0, lastFailureAt: 0, opens: 0, failures: 0, successes: 0, rejected: 0 }
      this.breakers.set(provider, b)
    }
    return b
  }

  private emit(provider: string, b: ProviderBreaker, event: string, extra: Record<string, unknown> = {}): void {
    this.opts.log(`[llm-breaker] ${JSON.stringify({ event, provider, state: b.state, consecutiveFailures: b.consecutiveFailures, opens: b.opens, ...extra })}`)
  }

  /**
   * May a request go to this provider now? An open breaker whose wait is over
   * moves to half-open and admits exactly one probe; further callers are
   * refused until the probe reports back.
   */
  allow(provider: string): boolean {
    const b = this.get(provider)
    if (b.state === 'closed') return true
    if (b.state === 'open') {
      if (this.opts.now() - b.openedAt < this.opts.openMs) {
        b.rejected++
        return false
      }
      b.state = 'half_open'
      b.probeInFlight = true
      b.probeStartedAt = this.opts.now()
      this.emit(provider, b, 'half_open_probe')
      return true
    }
    // half_open: one probe at a time. A probe that never reported back (its
    // caller gave up) is replaced after another openMs, so the provider is
    // not refused forever.
    if (b.probeInFlight && this.opts.now() - b.probeStartedAt < this.opts.openMs) {
      b.rejected++
      return false
    }
    b.probeInFlight = true
    b.probeStartedAt = this.opts.now()
    return true
  }

  /** Would allow() refuse right now? Does not change state. */
  isOpen(provider: string): boolean {
    const b = this.breakers.get(provider)
    if (!b || b.state === 'closed') return false
    if (b.state === 'open') return this.opts.now() - b.openedAt < this.opts.openMs
    return b.probeInFlight && this.opts.now() - b.probeStartedAt < this.opts.openMs
  }

  recordSuccess(provider: string): void {
    const b = this.get(provider)
    b.successes++
    const wasOpen = b.state !== 'closed'
    b.state = 'closed'
    b.consecutiveFailures = 0
    b.probeInFlight = false
    if (wasOpen) this.emit(provider, b, 'closed')
  }

  recordFailure(provider: string, reason = 'error'): void {
    const b = this.get(provider)
    const now = this.opts.now()
    if (this.opts.windowMs !== null && b.consecutiveFailures > 0 && now - b.lastFailureAt > this.opts.windowMs) {
      b.consecutiveFailures = 0
    }
    b.lastFailureAt = now
    b.failures++
    b.consecutiveFailures++
    if (b.state === 'half_open') {
      this.open(provider, b, `probe failed: ${reason}`)
      return
    }
    if (b.state === 'closed' && b.consecutiveFailures >= this.opts.failureThreshold) {
      this.open(provider, b, reason)
    }
  }

  /**
   * A provider-wide rate limit (no key of the provider is left to try): open
   * at once, so requests stop going to it until the half-open probe (router v2).
   */
  recordRateLimit(provider: string): void {
    const b = this.get(provider)
    b.failures++
    b.consecutiveFailures++
    b.lastFailureAt = this.opts.now()
    if (b.state !== 'open') this.open(provider, b, 'rate limited (no key left)')
  }

  private open(provider: string, b: ProviderBreaker, reason: string): void {
    b.state = 'open'
    b.openedAt = this.opts.now()
    b.probeInFlight = false
    b.opens++
    this.emit(provider, b, 'opened', { reason: reason.slice(0, 120), retryInMs: this.opts.openMs })
  }

  /** True when every listed provider is refusing requests (nothing to try). */
  allOpen(providers: readonly string[]): boolean {
    return providers.length > 0 && providers.every((p) => this.isOpen(p))
  }

  snapshot(): BreakerSnapshot[] {
    return Array.from(this.breakers.entries()).map(([provider, b]) => ({
      provider,
      state: b.state === 'open' && this.opts.now() - b.openedAt >= this.opts.openMs ? 'half_open' : b.state,
      consecutiveFailures: b.consecutiveFailures,
      opens: b.opens,
      failures: b.failures,
      successes: b.successes,
      rejected: b.rejected,
      retryAt: b.state === 'open' ? b.openedAt + this.opts.openMs : null,
    }))
  }

  reset(): void {
    this.breakers.clear()
  }
}

/** A rate limit is one key's problem (key cooldowns handle it), not an outage. */
export function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { statusCode?: number; status?: number; message?: string }
  if (e.statusCode === 429 || e.status === 429) return true
  return /rate.?limit|too many requests/i.test(e.message ?? '')
}

/** Is this error a timeout / abort rather than a provider's own answer? */
export function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: string; message?: string; code?: string }
  return e.name === 'TimeoutError' || e.name === 'AbortError' || e.code === 'ETIMEDOUT'
    || /timed? ?out|aborted/i.test(e.message ?? '')
}

/**
 * The process-wide breakers used by the provider router. Values come from
 * config/flags.json, then env, then the previous defaults (3 failures, 30 s,
 * no window); see lib/llm/router-config.ts.
 */
export const providerBreakers = new CircuitBreakers({
  failureThreshold: getRouterConfig().breaker.failures,
  openMs: getRouterConfig().breaker.openMs,
  windowMs: getRouterConfig().breaker.windowMs,
})
