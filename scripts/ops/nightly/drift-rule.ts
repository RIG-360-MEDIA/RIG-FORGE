/**
 * Drift rule and the "explained" test (plan ST7.01.05; TH-18, AL-11).
 *
 * A drop is a fall of MORE than 2 points in M-CTX-01 against the median of the
 * previous 7 good nights, or against the last gate value. The threshold applies
 * only to splits with n >= 100 (smaller: reported only). A drop is EXPLAINED
 * only by a ledger EXPLAIN row that (a) names the deliberate change, (b) was
 * filed before or within 24 h after the change, (c) links its evidence, and
 * whose change date falls between the two compared nights. An EXPLAIN that
 * expected the metric to go UP does not explain a drop: that is a regression of
 * the change (SUB c).
 */
import { medianDrift } from './drift'
import type { SeriesRow } from './series'

export interface ExplainRow {
  id: string
  /** PR merge SHA, flag switch, alias swap, gold update, provider change. */
  change: string
  changedAt: string
  filedAt: string
  evidence: string
  splits: string[]
  metric: string
  expected: 'up' | 'down' | 'none'
}

export type DriftStatus = 'NO DROP' | 'REPORT ONLY' | 'OPEN' | 'EXPLAINED' | 'REGRESSION'

export interface DriftVerdict {
  split: string
  metric: string
  value: number
  vsMedian: number | null
  vsGate: number | null
  status: DriftStatus
  explainedBy: string | null
  note: string
}

const DAY_MS = 86_400_000

export function validExplain(e: ExplainRow): boolean {
  const filed = Date.parse(e.filedAt)
  const changed = Date.parse(e.changedAt)
  return !!e.change && !!e.evidence && Number.isFinite(filed) && Number.isFinite(changed) && filed <= changed + DAY_MS
}

export function evaluateDrift(args: {
  history: SeriesRow[]
  today: SeriesRow
  gateValue: number | null
  explains: ExplainRow[]
  points?: number
  minN?: number
}): DriftVerdict {
  const points = args.points ?? 2
  const minN = args.minN ?? 100
  const t = args.today
  const m = medianDrift(args.history, t, { points })
  const vsGate = args.gateValue === null ? null : Math.round((t.value! - args.gateValue) * 1e9) / 1e9
  const dropped = m.drop || (vsGate !== null && -vsGate > points)
  const base = { split: t.split, metric: t.metric, value: t.value!, vsMedian: m.delta, vsGate, explainedBy: null as string | null }
  if (!dropped) return { ...base, status: 'NO DROP', note: '' }
  if (t.n < minN) return { ...base, status: 'REPORT ONLY', note: `n=${t.n} < ${minN}: reported, not alerted` }
  const prevNight = args.history.filter((r) => r.split === t.split && r.metric === t.metric && r.status === 'OK' && r.date < t.date).map((r) => r.date).sort().at(-1) ?? ''
  const candidates = args.explains.filter((e) => e.metric === t.metric && e.splits.includes(t.split) && e.changedAt.slice(0, 10) > prevNight && e.changedAt.slice(0, 10) <= t.date)
  const valid = candidates.filter(validExplain)
  const down = valid.find((e) => e.expected !== 'up')
  if (down) return { ...base, status: 'EXPLAINED', explainedBy: down.id, note: down.change }
  const up = valid.find((e) => e.expected === 'up')
  if (up) return { ...base, status: 'REGRESSION', explainedBy: up.id, note: `${up.change} was expected to improve ${t.metric}: a regression of that change (LG-3)` }
  return { ...base, status: 'OPEN', note: candidates.length ? 'EXPLAIN rows found but filed late or without evidence' : 'no EXPLAIN row' }
}
