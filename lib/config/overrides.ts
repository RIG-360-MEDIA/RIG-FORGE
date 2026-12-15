/**
 * Runtime kill-switch overrides (plan ST0.02.06, RT2-08). Overrides live in
 * the FlagOverride table and win over config/flags.json and env; the loader
 * re-reads them at most every 60 seconds, so a change made in one server
 * process reaches every other process within 60 s with no deploy.
 *
 * Off unless FORGE_KILL_SWITCH=1 (set once prisma/manual/2026-12-15-flag-override.sql
 * is applied, OWN-08): while off the loader never touches the database and
 * every flag resolves exactly as before.
 *
 * A read failure keeps the last values read (logged, shown in status()); a
 * process that never read the table resolves with no overrides.
 */
import { FLAG_DEFINITIONS, parseSwitch, resolveFlags, type FlagSource, type FlagValue } from './flags'

export const OVERRIDE_REFRESH_MS = 60_000

type Env = Record<string, string | undefined>

export function killSwitchEnabled(env: Env = process.env): boolean {
  return env.FORGE_KILL_SWITCH?.trim() === '1'
}

export interface OverrideRow { name: string; value: string; setBy: string; setAt: Date; reason: string }

export interface OverrideAuditEntry {
  action: 'set' | 'preset' | 'refused' | 'seed'
  setBy: string
  reason: string
  preset: string | null
  before: Record<string, string>
  after: Record<string, string>
  allowed: boolean
  refusal: string | null
  codeTreeHash: string | null
  configHash: string | null
  services: unknown
}

/** Storage for overrides: current set plus an append-only audit. */
export interface OverrideStore {
  list(): Promise<OverrideRow[]>
  /** Replaces the whole override set and writes its audit row, atomically. */
  replace(next: Record<string, string>, meta: { setBy: string; reason: string; at: Date }, audit: OverrideAuditEntry): Promise<void>
  /** Audit row for a refused attempt (nothing else changes). */
  audit(entry: OverrideAuditEntry): Promise<void>
}

export class OverrideCache {
  private values: Record<string, string> = {}
  private loadedAt: number | null = null
  private lastError: string | null = null
  private inflight: Promise<void> | null = null

  constructor(
    private readonly load: () => Promise<Record<string, string>>,
    private readonly refreshMs: number = OVERRIDE_REFRESH_MS,
    private readonly enabled: () => boolean = () => true,
  ) {}

  /** Current overrides, re-read when the last read is refreshMs old or older. */
  async get(now: number): Promise<Record<string, string>> {
    if (!this.enabled()) return {}
    if (this.loadedAt === null || now - this.loadedAt >= this.refreshMs) await this.refresh(now)
    return { ...this.values }
  }

  /** Last values read, without waiting; starts a background refresh when due. */
  peek(now: number): Record<string, string> {
    if (!this.enabled()) return {}
    if (this.loadedAt === null || now - this.loadedAt >= this.refreshMs) void this.refresh(now)
    return { ...this.values }
  }

  /** Forces the next get() to read the table (the writing process sees its own change at once). */
  invalidate(): void {
    this.loadedAt = null
  }

  status() {
    return { loadedAt: this.loadedAt === null ? null : new Date(this.loadedAt).toISOString(), lastError: this.lastError }
  }

  private refresh(now: number): Promise<void> {
    if (!this.inflight) {
      this.inflight = this.load()
        .then((v) => { this.values = { ...v }; this.lastError = null })
        .catch((err: unknown) => {
          this.lastError = err instanceof Error ? err.message : 'read failed'
          console.error('[flag-override] could not read overrides; keeping the last values read:', this.lastError)
        })
        .finally(() => { this.loadedAt = now; this.inflight = null })
    }
    return this.inflight
  }
}

/** How long an answer request waits for the first (or a due) override read before going on with the last values. */
export const PRIME_TIMEOUT_MS = 1_500

export interface FlagRead { value: FlagValue; source: FlagSource; at: number }

/**
 * One slot per process on globalThis, so every server bundle in the process
 * (Next may compile a module once per route) shares the same override cache
 * and the same read record (S1.08 missing-items 3).
 */
interface FlagRuntime { cache: OverrideCache | null; reads: Map<string, { first: FlagRead; last: FlagRead }> }
const SLOT = Symbol.for('forge.flagRuntime')

function runtimeState(): FlagRuntime {
  const g = globalThis as unknown as Record<symbol, FlagRuntime | undefined>
  if (!g[SLOT]) g[SLOT] = { cache: null, reads: new Map() }
  return g[SLOT]!
}

/** Registers the process-wide cache (done by the DB-backed store module, lib/config/override-store.ts). */
export function setProcessOverrideCache(cache: OverrideCache | null): void {
  runtimeState().cache = cache
}

export function hasProcessOverrideCache(): boolean {
  return runtimeState().cache !== null
}

/** The override set this process applies now (empty while the kill-switch is off or nothing was read). */
export function currentOverrides(env: Env = process.env, now: number = Date.now()): Record<string, string> {
  const cache = runtimeState().cache
  return cache && killSwitchEnabled(env) ? cache.peek(now) : {}
}

/**
 * Waits (at most timeoutMs) for the first override read, or a due refresh,
 * so the first answer after a restart already sees the kill-switch. Called by
 * the answer path before it reads any flag (lib/config/runtime-flags.ts).
 * A read that fails or is slow leaves the last values read (none after a
 * restart: flags.json and env apply, as documented for #55).
 */
export async function primeOverrides(now: number = Date.now(), timeoutMs: number = PRIME_TIMEOUT_MS): Promise<void> {
  const cache = runtimeState().cache
  if (!cache || !killSwitchEnabled()) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs) })
  try {
    await Promise.race([cache.get(now).then(() => undefined), timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** First and last read of every flag read through runtimeFlag() in this process (config-status, route tests). */
export function runtimeFlagReads(): Record<string, { first: FlagRead; last: FlagRead }> {
  return Object.fromEntries(runtimeState().reads)
}

/**
 * A flag's value with kill-switch overrides applied (override > env > flags.json).
 * Every B1/B2 flag (quality switches, tuned settings, B2 timeouts) MUST be read
 * through this so the kill-switch reaches it and config_hash describes what
 * runs; tests/unit/flag-wiring.test.ts enforces it.
 */
export function runtimeFlag(name: string, env: Env = process.env, now: number = Date.now()): FlagValue {
  const def = FLAG_DEFINITIONS[name]
  if (!def) throw new Error(`unknown flag ${name}: add it to config/flags.json`)
  const r = resolveFlags(env, currentOverrides(env, now), { [name]: def })[0]
  const reads = runtimeState().reads
  const read: FlagRead = { value: r.value, source: r.source, at: now }
  const seen = reads.get(name)
  reads.set(name, { first: seen?.first ?? read, last: read })
  return r.value
}

const warnedBadSwitch = new Set<string>()

/**
 * A switch flag through runtimeFlag() and the one grammar (parseSwitch).
 * Unset (null) is off. A value outside the grammar is OFF (fail safe: a typo
 * never switches a quality feature on) and is logged once per value;
 * /api/config-status lists it under flagProblems.
 */
export function runtimeSwitch(name: string, env: Env = process.env, now: number = Date.now()): boolean {
  const v = runtimeFlag(name, env, now)
  if (v === null) return false
  try {
    return parseSwitch(String(v), name)
  } catch (e) {
    const key = `${name}=${String(v)}`
    if (!warnedBadSwitch.has(key)) {
      warnedBadSwitch.add(key)
      console.error(`[flags] ${(e as Error).message}; treated as off`)
    }
    return false
  }
}
