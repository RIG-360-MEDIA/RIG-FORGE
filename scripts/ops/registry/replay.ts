/**
 * Registry replay on every registry change (plan ST0.11.05; M-OPS-12, TH-31,
 * AL-28; RT4-02). Pure: registry snapshots, items and H-RET item results are
 * passed in, so the rules are unit-tested on fixture rows.
 *
 * A registry change (state, edition, approval / status) changes state scope
 * and edition resolution, which neither the shelf nor the rules replay sees.
 * For the BY-DEV / BY-VAL items whose gold documents or last retrieved
 * documents carry a changed row: reach must not drop > 2 points, 0
 * cross-state citations, no filter-harm increase in any state group, and
 * every changed row must be covered by >= 1 item. Otherwise the registry part
 * of the data-content flag is false and AL-28 fires; an uncovered row "waits
 * for the next gate".
 */

export const REGISTRY_FIELDS = ['jurisdictionState', 'edition', 'status', 'reviewStatus'] as const
export const REACH_DROP_POINTS = 2

export interface RegistryRow {
  id: string
  jurisdictionState: string | null
  /** Edition identity: effectiveFrom / year / supersedes, as one comparable string. */
  edition: string | null
  status: string
  reviewStatus: string
}

export interface RowChange {
  id: string
  fields: string[]
  before: RegistryRow | null
  after: RegistryRow | null
}

export function changedRows(prev: RegistryRow[], cur: RegistryRow[]): RowChange[] {
  const before = new Map(prev.map((r) => [r.id, r]))
  const after = new Map(cur.map((r) => [r.id, r]))
  const out: RowChange[] = []
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(id) ?? null
    const a = after.get(id) ?? null
    const fields = !b ? ['added'] : !a ? ['removed'] : REGISTRY_FIELDS.filter((f) => (b[f] ?? null) !== (a[f] ?? null))
    if (fields.length) out.push({ id, fields: [...fields], before: b, after: a })
  }
  return out.sort((x, y) => x.id.localeCompare(y.id))
}

export interface CandidateItem {
  id: string
  split: string
  state: string | null
  goldDocIds: string[]
  /** Documents the item retrieved in the last nightly run. */
  lastRetrieved: string[]
}

export function coveringItems(changes: RowChange[], items: CandidateItem[]): CandidateItem[] {
  const ids = new Set(changes.map((c) => c.id))
  return items.filter((it) => it.goldDocIds.some((d) => ids.has(d)) || it.lastRetrieved.some((d) => ids.has(d)))
}

export interface ItemRun {
  id: string
  reached: boolean
  /** Documents cited / in the final context, best first. */
  retrieved: string[]
  /** M-RET-06: a hard filter removed a gold unit the unscoped pass ranked in its top 20. */
  filterHarm: boolean
}

export interface RegistryReplayReport {
  ran: boolean
  changes: RowChange[]
  covered: string[]
  uncoveredRows: string[]
  coverage: number | null
  reachBefore: number | null
  reachAfter: number | null
  reachDelta: number | null
  crossState: Array<{ itemId: string; docId: string; itemState: string; docState: string }>
  filterHarm: Record<string, { before: number; after: number }>
  dataContent: boolean
  /** A real failure (reach, cross-state, filter harm, missing runs): fires AL-28. Coverage gaps alone do not. */
  failed: boolean
  reasons: string[]
}

const pct = (xs: boolean[]) => (xs.length ? (100 * xs.filter(Boolean).length) / xs.length : null)

export function evaluateRegistryReplay(args: {
  changes: RowChange[]
  items: CandidateItem[]
  before: Record<string, ItemRun>
  after: Record<string, ItemRun>
  /** Current registry state per document (null = central, never cross-state). */
  docState: Map<string, string | null>
}): RegistryReplayReport {
  if (!args.changes.length) {
    return { ran: false, changes: [], covered: [], uncoveredRows: [], coverage: null, reachBefore: null, reachAfter: null, reachDelta: null, crossState: [], filterHarm: {}, dataContent: true, failed: false, reasons: [] }
  }
  const covered = coveringItems(args.changes, args.items)
  const coveredDocs = new Set(covered.flatMap((it) => [...it.goldDocIds, ...it.lastRetrieved]))
  const uncoveredRows = args.changes.map((c) => c.id).filter((id) => !coveredDocs.has(id))
  const runs = covered.filter((it) => args.before[it.id] && args.after[it.id])
  const reachBefore = pct(runs.map((it) => args.before[it.id]!.reached))
  const reachAfter = pct(runs.map((it) => args.after[it.id]!.reached))
  const reachDelta = reachBefore === null || reachAfter === null ? null : Math.round((reachAfter - reachBefore) * 1e9) / 1e9

  const crossState: RegistryReplayReport['crossState'] = []
  for (const it of covered) {
    if (!it.state) continue
    for (const d of args.after[it.id]?.retrieved ?? []) {
      const s = args.docState.get(d)
      if (s && s.toLowerCase() !== it.state.toLowerCase()) crossState.push({ itemId: it.id, docId: d, itemState: it.state, docState: s })
    }
  }
  const filterHarm: RegistryReplayReport['filterHarm'] = {}
  for (const it of covered) {
    const g = it.state ?? 'central'
    filterHarm[g] ??= { before: 0, after: 0 }
    if (args.before[it.id]?.filterHarm) filterHarm[g]!.before++
    if (args.after[it.id]?.filterHarm) filterHarm[g]!.after++
  }

  const reasons: string[] = []
  const missingRuns = covered.length - runs.length
  if (missingRuns) reasons.push(`${missingRuns} covering item(s) without a before/after run`)
  if (reachDelta !== null && -reachDelta > REACH_DROP_POINTS) reasons.push(`reach on covered items down ${(-reachDelta).toFixed(1)} points`)
  if (crossState.length) reasons.push(`${crossState.length} cross-state citation(s)`)
  const harmUp = Object.entries(filterHarm).filter(([, v]) => v.after > v.before)
  if (harmUp.length) reasons.push(`filter harm up in ${harmUp.map(([k]) => k).join(', ')}`)
  const failed = reasons.length > 0
  if (uncoveredRows.length) reasons.push(`${uncoveredRows.length} changed row(s) with no covering item: not data-content, waits for the next gate`)
  return {
    ran: true, changes: args.changes, covered: covered.map((c) => c.id), uncoveredRows,
    coverage: (args.changes.length - uncoveredRows.length) / args.changes.length,
    reachBefore, reachAfter, reachDelta, crossState, filterHarm, dataContent: reasons.length === 0, failed, reasons,
  }
}
