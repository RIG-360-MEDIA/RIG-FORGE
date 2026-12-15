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
import { FLAG_DEFINITIONS, resolveFlags, type FlagValue } from './flags'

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

let processCache: OverrideCache | null = null

/** Registers the process-wide cache (done by the DB-backed store module). */
export function setProcessOverrideCache(cache: OverrideCache): void {
  processCache = cache
}

/**
 * A flag's value with kill-switch overrides applied (override > env > flags.json).
 * Quality flags (S1.08 onward) MUST be read through this so the kill-switch
 * reaches them; a test enforces it for every flag marked quality in flags.json.
 */
export function runtimeFlag(name: string, env: Env = process.env, now: number = Date.now()): FlagValue {
  const def = FLAG_DEFINITIONS[name]
  if (!def) throw new Error(`unknown flag ${name}: add it to config/flags.json`)
  const overrides = processCache && killSwitchEnabled(env) ? processCache.peek(now) : {}
  return resolveFlags(env, overrides, { [name]: def })[0].value
}
