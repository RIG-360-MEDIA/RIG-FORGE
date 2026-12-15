/**
 * Nightly drift check (plan ST0.11.01 HOW c): a split's primary metric
 * dropping by MORE than 2 points against the median of the previous 7 good
 * nights raises an alert. Exactly 2.0 points is not a drop (T7-B3).
 * Only OK rows count; FAILED and SKIPPED nights are not history.
 */
import type { SeriesRow } from './series'

export const DRIFT_POINTS = 2
export const DRIFT_WINDOW = 7

export function median(xs: number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

export interface DriftResult {
  split: string
  metric: string
  today: number
  median: number | null
  nights: number
  delta: number | null
  drop: boolean
}

/** Previous good values of one split and metric, oldest first, before `date`. */
export function history(rows: SeriesRow[], split: string, metric: string, date: string, window = DRIFT_WINDOW): number[] {
  return rows
    .filter((r) => r.split === split && r.metric === metric && r.status === 'OK' && r.value !== null && r.date < date)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-window)
    .map((r) => r.value as number)
}

export function medianDrift(rows: SeriesRow[], today: SeriesRow, opts: { points?: number; window?: number } = {}): DriftResult {
  const points = opts.points ?? DRIFT_POINTS
  const past = history(rows, today.split, today.metric, today.date, opts.window ?? DRIFT_WINDOW)
  const med = median(past)
  const value = today.value ?? NaN
  // Rounded to 1e-9 so 70.0 - 68.0 is exactly 2 and never "2.0000000001".
  const delta = med === null ? null : Math.round((value - med) * 1e9) / 1e9
  return { split: today.split, metric: today.metric, today: value, median: med, nights: past.length, delta, drop: delta !== null && -delta > points }
}
