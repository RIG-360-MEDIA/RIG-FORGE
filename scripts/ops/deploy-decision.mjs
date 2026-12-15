// Pure deploy decision for scripts/deploy-check.mjs (plan ST0.02.04, C-04, RT2-08, RT4-06).
// No I/O here, so every case is unit-tested with fixture rows.
//
// Refuse while: a bylaws or NAS reindex is RUNNING with a fresh heartbeat; a t3 build
// holds a ForgeBuildLock with a fresh heartbeat; a build lock is stale (reported, never
// silently ignored); the database cannot be read. A rollback deploy (a commit production
// served before, whose (code_tree_hash, config_hash) pair is recorded in
// config/judged-hashes.json) is always allowed, logged and alerted, so a harmful change
// can be undone during a build. A NEW commit claiming to be a rollback is refused.

export const RUN_STALE_MS = 10 * 60 * 1000
export const LOCK_STALE_MS = 30 * 60 * 1000

/**
 * @param {{
 *   now: number,
 *   dbError?: string | null,
 *   runs?: Array<{ kind: string, startedAt: string|Date, heartbeatAt: string|Date }>,
 *   locks?: Array<{ id: string, kind: string, holder: string, startedAt: string|Date, heartbeatAt: string|Date }>,
 *   rollback?: { claimed: boolean, previouslyServed: boolean, pairRecorded: boolean } | null,
 * }} input
 * @returns {{ ok: boolean, code: 0|1|2, rollback: boolean, alert: boolean, lines: string[] }}
 */
export function decideDeploy(input) {
  const { now, dbError = null, runs = [], locks = [], rollback = null } = input
  const lines = []
  const age = (t) => now - new Date(t).getTime()

  if (rollback?.claimed) {
    if (rollback.previouslyServed && rollback.pairRecorded) {
      lines.push('deploy-check: ROLLBACK - previously served commit with a judged (code_tree_hash, config_hash) pair; build lock, reindex and CI waits are skipped; logged and alerted.')
      return { ok: true, code: 0, rollback: true, alert: true, lines }
    }
    lines.push('deploy-check: REFUSE - marked rollback but the commit was never served or its hash pair is not in config/judged-hashes.json.')
    return { ok: false, code: 1, rollback: false, alert: true, lines }
  }

  if (dbError) {
    lines.push(`deploy-check: REFUSE - could not read the run and lock tables: ${dbError}`)
    return { ok: false, code: 2, rollback: false, alert: false, lines }
  }

  let refuse = false
  for (const r of runs) {
    const a = age(r.heartbeatAt)
    const stale = a >= RUN_STALE_MS
    lines.push(`${r.kind} reindex RUNNING since ${new Date(r.startedAt).toISOString()}, heartbeat ${Math.round(a / 1000)}s ago${stale ? ' (stale: interrupted)' : ''}`)
    if (!stale) refuse = true
  }
  for (const l of locks) {
    const a = age(l.heartbeatAt)
    const stale = a >= LOCK_STALE_MS
    lines.push(`build lock ${l.id} (${l.kind}, holder ${l.holder}) held since ${new Date(l.startedAt).toISOString()}, heartbeat ${Math.round(a / 1000)}s ago${stale ? ' (stale: no heartbeat for 30 minutes; clear it by hand after checking the build)' : ''}`)
    refuse = true // a stale lock also refuses: it is reported, never silently ignored
  }
  if (refuse) {
    lines.push('deploy-check: REFUSE - a reindex or build is running (or a build lock is stale); a deploy now would kill it or deploy against a half-built index.')
    return { ok: false, code: 1, rollback: false, alert: false, lines }
  }
  lines.push('deploy-check: OK - no reindex or build running.')
  return { ok: true, code: 0, rollback: false, alert: false, lines }
}
