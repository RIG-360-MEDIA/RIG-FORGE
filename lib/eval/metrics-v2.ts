/**
 * Generation and abstention metrics over v2 verdicts (eval/METRICS.md,
 * plan file 05 sections 3.3 and 3.4). Pure functions over scored rows.
 * Rows without a verdict (`unscored`) are left out of every denominator and
 * counted in `unscored`, so a missing judge run is visible, never silent.
 * ERROR rows stay in: an error is "not correct after one retry" (M-GEN-01a).
 */
import { behaviourOf, type GoldItemV2, type ScoreV2 } from './scorer-v2'

export interface ScoredRow { item: GoldItemV2; score: ScoreV2 }
export interface Frac { k: number; n: number; unscored: number }

const answerable = (r: ScoredRow) => ['answer', 'trap'].includes(behaviourOf(r.item))

function frac(rows: ScoredRow[], inDenominator: (r: ScoredRow) => boolean, inNumerator: (r: ScoredRow) => boolean): Frac {
  const pool = rows.filter(inDenominator)
  const scored = pool.filter((r) => r.score.outcome !== 'unscored')
  return { k: scored.filter(inNumerator).length, n: scored.length, unscored: pool.length - scored.length }
}

/** M-GEN-01a: success verdicts (CORRECT; ABSTAIN-INFORMED on an abstain-resolution trap) over answerable items. */
export function answerCorrectness(rows: ScoredRow[]): Frac {
  return frac(rows, answerable, (r) => r.score.success)
}

/** M-GEN-01b: success verdicts over all items. */
export function behaviourAccuracy(rows: ScoredRow[]): Frac {
  return frac(rows, () => true, (r) => r.score.success)
}

/** M-GEN-02: WRONG over all items (slice the rows for per-behaviour or per-state rates). */
export function wrongRate(rows: ScoredRow[]): Frac {
  return frac(rows, () => true, (r) => r.score.verdictClass === 'WRONG')
}

/** M-ABS-01: mean CRAG score (+1 success, +0.5 PARTIAL, 0 abstention or error, -1 WRONG) over scored rows. */
export function cragMean(rows: ScoredRow[]): number | null {
  const s = rows.filter((r) => r.score.crag !== null)
  return s.length ? s.reduce((t, r) => t + (r.score.crag ?? 0), 0) / s.length : null
}

/** M-ABS-02: ABSTAIN-FALSE over answerable items. */
export function overAbstention(rows: ScoredRow[]): Frac {
  return frac(rows, answerable, (r) => r.score.verdictClass === 'ABSTAIN-FALSE')
}

/** M-ABS-03: (ABSTAIN-INFORMED + PREMISE-CORRECTED) over unanswerable and false-premise items. */
export function abstentionRecall(rows: ScoredRow[]): Frac {
  return frac(rows, (r) => ['abstain', 'false_premise'].includes(behaviourOf(r.item)),
    (r) => r.score.verdictClass === 'ABSTAIN-INFORMED' || r.score.verdictClass === 'PREMISE-CORRECTED')
}

/** M-ABS-06: PREMISE-CORRECTED over false-premise items. */
export function premiseCorrectionRate(rows: ScoredRow[]): Frac {
  return frac(rows, (r) => behaviourOf(r.item) === 'false_premise', (r) => r.score.verdictClass === 'PREMISE-CORRECTED')
}
