/**
 * Metrics the gates need that sit on top of verdicts and scores (plan file 05
 * sections 3.2 and 3.4; eval/METRICS.md):
 * - M-ECE: expected calibration error over 10 equal-mass bins, with the BCa
 *   CI clustered by base item.
 * - M-ABS-04: selective accuracy, coverage and AURC over the sufficiency score.
 * - M-CTX-02: context precision (RAGAS rank-weighted).
 * - M-ABS-01: CRAG score with its BCa CI (per-row scores come from
 *   lib/eval/scorer-v2.ts outcomeV2).
 * - Cohen's kappa (TH-03 agreement; CI by bcaBootstrap over the pairs).
 */
import { bcaBootstrap, meanCi, type BootstrapCi, type BootstrapOptions } from './bootstrap'
import type { Candidate, GoldUnit } from './retrieval-metrics'

// ── M-ECE ───────────────────────────────────────────────────────────────────

export interface CalibrationRow { confidence: number; correct: boolean }

/**
 * Expected calibration error: rows sorted by confidence (stable) and cut into
 * `bins` equal-mass bins (bin i holds rows floor(i n / bins) .. floor((i + 1)
 * n / bins) - 1); ECE = sum over bins of (bin share) x |mean confidence -
 * accuracy|.
 */
export function expectedCalibrationError(rows: CalibrationRow[], bins = 10): number {
  if (!rows.length) return NaN
  for (const r of rows) if (!(r.confidence >= 0 && r.confidence <= 1)) throw new Error(`ECE: confidence must be in [0, 1], got ${r.confidence}`)
  const sorted = rows.map((r, i) => ({ r, i })).sort((x, y) => x.r.confidence - y.r.confidence || x.i - y.i).map((x) => x.r)
  const n = sorted.length
  const k = Math.min(bins, n)
  let ece = 0
  for (let b = 0; b < k; b++) {
    const part = sorted.slice(Math.floor((b * n) / k), Math.floor(((b + 1) * n) / k))
    if (!part.length) continue
    const conf = part.reduce((s, r) => s + r.confidence, 0) / part.length
    const acc = part.filter((r) => r.correct).length / part.length
    ece += (part.length / n) * Math.abs(conf - acc)
  }
  return ece
}

/** M-ECE with its BCa bootstrap CI clustered by base item (TH-26). */
export function eceWithCi<T extends CalibrationRow>(rows: T[], opts: BootstrapOptions<T> & { bins?: number } = {}): BootstrapCi {
  return bcaBootstrap(rows, (rs) => expectedCalibrationError(rs, opts.bins ?? 10), opts)
}

// ── M-ABS-04 ────────────────────────────────────────────────────────────────

export interface SelectiveRow {
  /** Sufficiency / confidence score; higher = more willing to answer. */
  confidence: number
  answered: boolean
  /** Judged correct; null when there is no answer to judge. */
  correct: boolean | null
}

export interface SelectiveMetrics {
  n: number
  answered: number
  correctAnswered: number
  /** CORRECT / answered answerable items (null when nothing was answered). */
  selectiveAccuracy: number | null
  /** answered / answerable items. */
  coverage: number
  /** Area under the risk-coverage curve over the judged rows (null when none). */
  aurc: number | null
  /** Rows with a judged answer that enter the AURC. */
  aurcRows: number
}

/**
 * Selective accuracy, coverage and AURC over ANSWERABLE items. The AURC ranks
 * the judged rows by confidence (high first); at each tie group's end the
 * risk is (wrong so far) / (rows so far), weighted by the group's share, so
 * tied scores cannot be ordered to flatter the curve (Geifman and El-Yaniv
 * 2017; tie rule: this file's inference).
 */
export function selectiveMetrics(rows: SelectiveRow[]): SelectiveMetrics {
  const answeredRows = rows.filter((r) => r.answered)
  const correctAnswered = answeredRows.filter((r) => r.correct === true).length
  const judged = rows.filter((r) => r.correct !== null).sort((a, b) => b.confidence - a.confidence)
  let aurc: number | null = null
  if (judged.length) {
    let area = 0, wrong = 0, i = 0
    while (i < judged.length) {
      let j = i
      while (j < judged.length && judged[j]!.confidence === judged[i]!.confidence) { if (judged[j]!.correct === false) wrong++; j++ }
      area += ((j - i) / judged.length) * (wrong / j)
      i = j
    }
    aurc = area
  }
  return {
    n: rows.length, answered: answeredRows.length, correctAnswered,
    selectiveAccuracy: answeredRows.length ? correctAnswered / answeredRows.length : null,
    coverage: rows.length ? answeredRows.length / rows.length : 0,
    aurc, aurcRows: judged.length,
  }
}

// ── M-CTX-02 ────────────────────────────────────────────────────────────────

/**
 * Context precision (RAGAS): sum over k = 1..K of Precision@k x v_k, divided
 * by the relevant passages in the top K; 0 when none is relevant.
 */
export function contextPrecision(relevant: boolean[]): number {
  let hits = 0, sum = 0
  relevant.forEach((v, i) => {
    if (!v) return
    hits++
    sum += hits / (i + 1)
  })
  return hits ? sum / hits : 0
}

/**
 * Resolver relevance of ranked passages (rel >= 1 of M-RET-02): a gold point
 * of the item, or a passage on the same file and page as a gold unit.
 */
export function resolverRelevance(units: GoldUnit[], ranked: Candidate[]): boolean[] {
  const gold = new Set(units.flatMap((u) => u.point_ids))
  const places = new Set(units.filter((u) => u.file && u.page != null).map((u) => `${u.file!.toLowerCase()}#${u.page}`))
  return ranked.map((c) => gold.has(c.id) || (!!c.file && c.page != null && places.has(`${c.file.toLowerCase()}#${c.page}`)))
}

// ── M-ABS-01 ────────────────────────────────────────────────────────────────

/** CRAG mean (+1 success, +0.5 PARTIAL, 0 abstention or error, -1 WRONG) with its BCa CI; unscored rows (crag null) are left out. */
export function cragWithCi<T extends { crag: number | null }>(rows: T[], opts: BootstrapOptions<T> = {}): BootstrapCi & { unscored: number } {
  const scored = rows.filter((r) => r.crag !== null)
  if (!scored.length) throw new Error('cragWithCi: no scored rows')
  return { ...meanCi(scored, (r) => r.crag as number, opts), unscored: rows.length - scored.length }
}

// ── Agreement ───────────────────────────────────────────────────────────────

/** Cohen's kappa of two raters' labels; NaN when chance agreement is 1 (a single category). */
export function cohenKappa(pairs: Array<[string, string]>): number {
  if (!pairs.length) return NaN
  const n = pairs.length
  const left = new Map<string, number>(), right = new Map<string, number>()
  let agree = 0
  for (const [x, y] of pairs) {
    if (x === y) agree++
    left.set(x, (left.get(x) ?? 0) + 1)
    right.set(y, (right.get(y) ?? 0) + 1)
  }
  let pe = 0
  for (const [k, v] of left) pe += (v / n) * ((right.get(k) ?? 0) / n)
  return pe >= 1 ? NaN : (agree / n - pe) / (1 - pe)
}
