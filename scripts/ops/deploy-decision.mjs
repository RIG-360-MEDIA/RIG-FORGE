// Pure deploy decision for scripts/deploy-check.mjs (plan ST0.02.04, C-04, RT2-08, RT4-06).
// No I/O here, so every case is unit-tested with fixture rows.
//
// Refuse while: a bylaws or NAS reindex is RUNNING with a fresh heartbeat; a t3 build
// holds a ForgeBuildLock with a fresh heartbeat; a build lock is stale (reported, never
// silently ignored); the database cannot be read; the lock table is required but missing,
// or present but its sentinel row is invisible to the checking role (an RLS table with no
// policy for that role returns zero rows, not an error, RT-P0A-03/-23). A rollback deploy (a commit production
// served before, whose (code_tree_hash, config_hash) pair is recorded in
// config/judged-hashes.json) is always allowed, logged and alerted, so a harmful change
// can be undone during a build. A NEW commit claiming to be a rollback is refused. The
// rollback facts are verified by scripts/ops/rollback-verify.mjs (served per the
// post-deploy run history on main; pair from config/judged-hashes.json on origin/main).

export const RUN_STALE_MS = 10 * 60 * 1000
export const LOCK_STALE_MS = 30 * 60 * 1000

/**
 * @param {{
 *   now: number,
 *   dbError?: string | null,
 *   runs?: Array<{ kind: string, startedAt: string|Date, heartbeatAt: string|Date }>,
 *   locks?: Array<{ id: string, kind: string, holder: string, startedAt: string|Date, heartbeatAt: string|Date }>,
 *   lockTable?: { present: boolean, sentinelVisible: boolean, required: boolean },
 *   rollback?: { claimed: boolean, previouslyServed: boolean, pairRecorded: boolean, reasons?: string[] } | null,
 * }} input
 * @returns {{ ok: boolean, code: 0|1|2, rollback: boolean, alert: boolean, lines: string[] }}
 */
export function decideDeploy(input) {
  const { now, dbError = null, runs = [], locks = [], lockTable = null, rollback = null } = input
  const lines = []
  const age = (t) => now - new Date(t).getTime()

  if (rollback?.claimed) {
    if (rollback.previouslyServed && rollback.pairRecorded) {
      lines.push('deploy-check: ROLLBACK - previously served commit with a judged (code_tree_hash, config_hash) pair; build lock, reindex and CI waits are skipped; logged and alerted.')
      return { ok: true, code: 0, rollback: true, alert: true, lines }
    }
    for (const r of rollback.reasons ?? []) lines.push(`rollback: ${r}`)
    lines.push('deploy-check: REFUSE - marked rollback but the commit was never served or its hash pair is not in config/judged-hashes.json.')
    return { ok: false, code: 1, rollback: false, alert: true, lines }
  }

  if (dbError) {
    lines.push(`deploy-check: REFUSE - could not read the run and lock tables: ${dbError}`)
    return { ok: false, code: 2, rollback: false, alert: false, lines }
  }

  if (lockTable) {
    if (!lockTable.present && lockTable.required) {
      lines.push('deploy-check: REFUSE - the ForgeBuildLock table is missing (or this role has no USAGE on its schema); build locks cannot be checked.')
      return { ok: false, code: 2, rollback: false, alert: false, lines }
    }
    if (!lockTable.present) {
      lines.push('deploy-check: note - ForgeBuildLock table not present yet (SQL 2026-12-15-forge-build-lock.sql pending, OWN-08); build locks not checked.')
    } else if (!lockTable.sentinelVisible) {
      lines.push('deploy-check: REFUSE - the ForgeBuildLock sentinel row is not visible to this role (RLS policy or grant missing), so a held lock would be invisible too.')
      return { ok: false, code: 2, rollback: false, alert: false, lines }
    }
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
