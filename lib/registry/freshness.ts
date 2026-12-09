/**
 * Library freshness (bylaws freshness, step 4). The box watcher reports every
 * check of every official source; an answer says when the library was last
 * checked against that state's sources, and a monitor flags a state whose
 * check is overdue or a source that broke. Pure: the store is watch-store.ts.
 *
 * Never bluff: a state with no successful check says so; it never borrows
 * another state's date.
 */
import { formatDate } from './dates'

export interface SourceCheck {
  sourceId: string
  state: string
  lastCheckedAt: Date | null
  /** Last check that read the listing and found its links. */
  lastOkAt: Date | null
  consecutiveFailures: number
  lastError: string | null
  /** Links found on the listing at the last good check; 0 after links were seen before = layout changed. */
  linkCount: number | null
  /** Most links ever seen on this listing (a drop to 0 is a broken source, not an empty one). */
  maxLinkCount: number | null
}

/** The watcher runs daily; a state not checked for this long is overdue. */
export const OVERDUE_HOURS = 36
/** Failures in a row before a source counts as broken (one failure is a flaky site, not a break). */
export const BROKEN_AFTER = 2

const IST_MS = 5.5 * 3600 * 1000
const istDay = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10)

/**
 * When the whole state was last checked: the OLDEST last good check among its
 * sources, so one healthy source never hides a broken one. A source that has
 * never had a good check is left out (the monitor alerts on it); none at all: null.
 */
export function stateCheckedAt(checks: SourceCheck[], state: string): Date | null {
  let oldest: Date | null = null
  for (const c of checks) {
    if (c.state !== state || !c.lastOkAt) continue
    if (!oldest || c.lastOkAt < oldest) oldest = c.lastOkAt
  }
  return oldest
}

/** The line an answer ends with. */
export function freshnessLine(state: string | null, checkedAt: Date | null, hindi = false): string | null {
  if (!state) return null
  if (!checkedAt) {
    return hindi
      ? `${state} के लिए लाइब्रेरी की अभी तक आधिकारिक स्रोतों से जाँच नहीं हुई है।`
      : `Library not yet checked against ${state}'s official sources.`
  }
  const day = formatDate(istDay(checkedAt), hindi)
  return hindi ? `${state} के लिए लाइब्रेरी की अंतिम जाँच: ${day}।` : `Library last checked for ${state} on ${day}.`
}

export type Problem =
  | { kind: 'overdue'; state: string; lastOkAt: Date | null; hours: number | null }
  | { kind: 'broken'; sourceId: string; state: string; reason: string }

function brokenReason(c: SourceCheck): string | null {
  if (c.consecutiveFailures >= BROKEN_AFTER) return `${c.consecutiveFailures} failed checks in a row: ${c.lastError ?? 'no error recorded'}`
  if (c.linkCount === 0 && (c.maxLinkCount ?? 0) > 0) return `no document links on the listing any more (was ${c.maxLinkCount}): the page changed`
  return null
}

/**
 * What the monitor alerts on: each watched state whose last good check is
 * older than OVERDUE_HOURS, and each broken source.
 */
export function problems(checks: SourceCheck[], now = new Date(), overdueHours = OVERDUE_HOURS): Problem[] {
  const out: Problem[] = []
  const states = [...new Set(checks.map((c) => c.state))].sort()
  for (const state of states) {
    // Overdue: no source of the state checked recently (a single broken source is "broken" below).
    const at = checks.filter((c) => c.state === state && c.lastOkAt).reduce<Date | null>((best, c) => (!best || c.lastOkAt! > best ? c.lastOkAt : best), null)
    const hours = at ? (now.getTime() - at.getTime()) / 3_600_000 : null
    if (hours === null || hours > overdueHours) out.push({ kind: 'overdue', state, lastOkAt: at, hours: hours === null ? null : Math.round(hours) })
  }
  for (const c of checks) {
    const reason = brokenReason(c)
    if (reason) out.push({ kind: 'broken', sourceId: c.sourceId, state: c.state, reason })
  }
  return out
}
