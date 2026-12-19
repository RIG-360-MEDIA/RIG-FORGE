/**
 * Bylaws sync pause (S1.08 missing-items 4; waiver M-15: the sync stays
 * paused from the B1 switch, because a sync writes v1-format points into
 * whatever the bylaws collection name points at, and after the switch that is
 * the hybrid collection).
 *
 * BYLAWS_SYNC_PAUSED (Render env; the same name in the t3 connector env for
 * scripts/nas-connector/bylaws_job.py) is read by the one flag grammar
 * (lib/config/flags.ts parseSwitch). A value outside the grammar PAUSES: a
 * typo must never let the sync write. BYLAWS_SYNC_PAUSED_REASON (optional,
 * plain text) is shown and logged with every skip.
 *
 * Deliberately not in config/flags.json: pausing the sync must not change
 * config_hash, so it never invalidates a judged kill-switch pair.
 */
import { parseSwitch } from '@/lib/config/flags'

type Env = Record<string, string | undefined>

export interface SyncPause { paused: boolean; reason: string | null }

export class BylawsSyncPausedError extends Error {
  constructor(reason: string) {
    super(`Bylaws sync is paused: ${reason}`)
    this.name = 'BylawsSyncPausedError'
  }
}

export function bylawsSyncPause(env: Env = process.env): SyncPause {
  const raw = env.BYLAWS_SYNC_PAUSED
  let paused: boolean
  let reason: string
  try {
    paused = parseSwitch(raw, 'BYLAWS_SYNC_PAUSED')
    reason = 'BYLAWS_SYNC_PAUSED=' + (raw ?? '').trim()
  } catch (e) {
    paused = true
    reason = `${(e as Error).message}; treated as paused`
  }
  if (!paused) return { paused: false, reason: null }
  const why = env.BYLAWS_SYNC_PAUSED_REASON?.trim().slice(0, 300)
  return { paused: true, reason: why ? `${why} (${reason})` : reason }
}

/** Logs one skipped sync attempt (who tried, why it was skipped). */
export function logSyncSkipped(entry: string, reason: string): void {
  console.warn(`[bylaws-sync] paused: ${entry} skipped: ${reason}`)
}
