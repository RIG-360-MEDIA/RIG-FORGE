/**
 * Gate report from a run's per-item rows (plan file 05 sections 2.1 and 7;
 * 10 ST0.05.05): per criterion PASS / BLOCK, the headline value with its CI,
 * numerator and denominator, the discordant counts b and c of paired tests,
 * p-values (Holm-adjusted where a family is named), the run manifest and the
 * row-file hashes. Never item text, item ids or per-item rows; slice cells
 * only when n >= 30 (Q-08), the others are counted as withheld.
 *
 * Rows are plain JSON objects; a criterion names fields by dotted path
 * (`retrieval_metrics.final-context.contextRecall`). The cluster of a row is
 * its `base_id`, else the id before "--" (variants move with their base item).
 */
import { meanCi, pooledRatioCi, signFlipTest, bcaBootstrap, DEFAULT_RESAMPLES, DEFAULT_SEED } from './bootstrap'
import { eceWithCi } from './quality-metrics'
import { holm, mcnemarExact, mcnemarOneSided, pairedNonInferiority, quantileCi, wilson, type PairedTable } from './stats'

export type Row = Record<string, unknown>
export type Where = Record<string, string | number | boolean | Array<string | number | boolean>>
export type Severity = 'HARD' | 'RELEASE' | 'INFO'
export const MIN_SLICE_N = 30

interface Base {
  id: string
  metric: string
  label?: string
  severity?: Severity
  where?: Where
  /** Point and bound thresholds (fractions for rates and means; field units for quantiles). */
  min?: number
  max?: number
  lowerMin?: number
  upperMax?: number
}
export type Criterion =
  | (Base & { kind: 'proportion'; field: string })
  | (Base & { kind: 'mean'; field: string })
  | (Base & { kind: 'pooled'; num: string; den: string })
  | (Base & { kind: 'zero'; field: string })
  | (Base & { kind: 'quantile'; field: string; q: number })
  | (Base & { kind: 'ece'; confidence: string; correct: string })
  | (Base & { kind: 'paired-binary'; field: string; better: 'higher' | 'lower'; test: 'superiority' | 'non-inferiority' | 'no-increase'; margin?: number; alpha?: number; holm?: string; bySlice?: string })
  | (Base & { kind: 'paired-mean'; field: string; better: 'higher' | 'lower'; test: 'superiority' | 'non-inferiority' | 'max-drop'; margin?: number; maxDrop?: number; alpha?: number })

export interface GateSpec {
  gate: string
  manifest?: Record<string, string | number | boolean | null>
  seed?: number
  resamples?: number
  /** Slice fields reported for unpaired proportion / mean criteria. */
  slices?: string[]
  criteria: Criterion[]
}

export type Result = 'PASS' | 'BLOCK' | 'REPORT'
export interface SliceCell { criterion: string; field: string; level: string; n: number; value: number; low: number | null; high: number | null; result?: Result }
export interface CriterionResult {
  id: string; metric: string; label: string; severity: Severity; kind: Criterion['kind']; n: number
  value: number | null; low: number | null; high: number | null
  num?: number; den?: number; b?: number; c?: number; p?: number; pAdjusted?: number
  threshold: string; result: Result; note?: string
}
export interface GateReport {
  gate: string; generatedAt: string; verdict: 'PASS' | 'BLOCK'; seed: number; resamples: number
  manifest: Record<string, string | number | boolean | null>; criteria: CriterionResult[]; slices: SliceCell[]; withheldSliceCells: number
}

export function get(row: Row, path: string): unknown {
  let cur: unknown = row
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[key]
  }
  return cur
}

export const clusterOf = (r: Row): string => String(r.base_id ?? String(r.id ?? '').split('--')[0])

function matches(r: Row, where?: Where): boolean {
  if (!where) return true
  return Object.entries(where).every(([k, want]) => {
    const v = get(r, k) as string | number | boolean
    return Array.isArray(want) ? want.includes(v) : v === want
  })
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'boolean' ? Number(v) : null)

function thresholdText(c: Base): string {
  const t: string[] = []
  if (c.min !== undefined) t.push(`point >= ${c.min}`)
  if (c.max !== undefined) t.push(`point <= ${c.max}`)
  if (c.lowerMin !== undefined) t.push(`lower >= ${c.lowerMin}`)
  if (c.upperMax !== undefined) t.push(`upper <= ${c.upperMax}`)
  return t.join('; ')
}

function judge(c: Base, value: number | null, low: number | null, high: number | null): Result {
  if (c.min === undefined && c.max === undefined && c.lowerMin === undefined && c.upperMax === undefined) return 'REPORT'
  if (value === null) return 'BLOCK'
  const ok = (c.min === undefined || value >= c.min) && (c.max === undefined || value <= c.max)
    && (c.lowerMin === undefined || (low !== null && low >= c.lowerMin)) && (c.upperMax === undefined || (high !== null && high <= c.upperMax))
  return ok ? 'PASS' : 'BLOCK'
}

interface Ctx { seed: number; resamples: number }

/** Unpaired criteria on one set of rows (also used per slice cell). */
function single(c: Exclude<Criterion, { kind: 'paired-binary' | 'paired-mean' }>, rows: Row[], ctx: Ctx): Omit<CriterionResult, 'id' | 'metric' | 'label' | 'severity' | 'kind' | 'threshold' | 'result'> {
  const boot = { cluster: clusterOf, seed: ctx.seed, resamples: ctx.resamples }
  switch (c.kind) {
    case 'proportion':
    case 'zero': {
      const k = rows.filter((r) => get(r, c.field) === true).length
      if (!rows.length) return { n: 0, value: null, low: null, high: null, note: 'no rows' }
      const w = wilson(k, rows.length)
      return { n: rows.length, value: w.p, low: w.low, high: w.high, num: k, den: rows.length }
    }
    case 'mean': {
      const vals = rows.filter((r) => num(get(r, c.field)) !== null)
      if (!vals.length) return { n: 0, value: null, low: null, high: null, note: 'no rows with a value' }
      const ci = meanCi(vals, (r) => num(get(r, c.field))!, boot)
      return { n: vals.length, value: ci.estimate, low: ci.low, high: ci.high, ...(vals.length < rows.length ? { note: `${rows.length - vals.length} rows without a value left out` } : {}) }
    }
    case 'pooled': {
      if (!rows.length) return { n: 0, value: null, low: null, high: null, note: 'no rows' }
      const n0 = rows.reduce((s, r) => s + (num(get(r, c.num)) ?? 0), 0)
      const d0 = rows.reduce((s, r) => s + (num(get(r, c.den)) ?? 0), 0)
      if (!d0) return { n: rows.length, value: null, low: null, high: null, num: n0, den: 0, note: 'denominator 0' }
      const ci = pooledRatioCi(rows, (r) => num(get(r, c.num)) ?? 0, (r) => num(get(r, c.den)) ?? 0, boot)
      return { n: rows.length, value: ci.estimate, low: ci.low, high: ci.high, num: n0, den: d0 }
    }
    case 'quantile': {
      const vals = rows.map((r) => num(get(r, c.field))).filter((v): v is number => v !== null)
      if (!vals.length) return { n: 0, value: null, low: null, high: null, note: 'no values' }
      const q = quantileCi(vals, c.q)
      return { n: q.n, value: q.value, low: q.low, high: q.high, note: `ranks ${q.ranks.lower ?? '-'}..${q.ranks.upper ?? '-'}, coverage ${(q.ranks.coverage * 100).toFixed(1)}%${q.ranks.upper === null ? '; upper bound not estimable at this n' : ''}` }
    }
    case 'ece': {
      const cal = rows.filter((r) => num(get(r, c.confidence)) !== null && typeof get(r, c.correct) === 'boolean')
        .map((r) => ({ ...r, confidence: num(get(r, c.confidence))!, correct: get(r, c.correct) as boolean }))
      if (!cal.length) return { n: 0, value: null, low: null, high: null, note: 'no rows with a score and a verdict' }
      const ci = eceWithCi(cal, boot)
      return { n: cal.length, value: ci.estimate, low: ci.low, high: ci.high }
    }
  }
}

interface Paired { cand: Row; base: Row }

function pairUp(cand: Row[], base: Row[], where?: Where): { pairs: Paired[]; unpaired: number } {
  const byId = new Map(base.map((r) => [String(r.id), r]))
  const pairs: Paired[] = []
  let unpaired = 0
  const seen = new Set<string>()
  for (const r of cand.filter((x) => matches(x, where))) {
    const b = byId.get(String(r.id))
    seen.add(String(r.id))
    if (b) pairs.push({ cand: r, base: b })
    else unpaired++
  }
  unpaired += base.filter((x) => matches(x, where) && !seen.has(String(x.id))).length
  return { pairs, unpaired }
}

type PB = Extract<Criterion, { kind: 'paired-binary' }>

function pairedTable(c: PB, pairs: Paired[]): PairedTable {
  // Oriented so that the "event" is the bad outcome; arm 1 = candidate.
  const bad = (r: Row) => (c.better === 'lower' ? get(r, c.field) === true : get(r, c.field) !== true)
  const t = { a: 0, b: 0, c: 0, d: 0 }
  for (const p of pairs) {
    const x = bad(p.cand), y = bad(p.base)
    if (x && y) t.a++
    else if (x) t.b++
    else if (y) t.c++
    else t.d++
  }
  return t
}

function pairedBinary(c: PB, pairs: Paired[]): { res: Partial<CriterionResult>; raw: number | null; pass?: boolean } {
  const t = pairedTable(c, pairs)
  const n = pairs.length
  const rate = pairs.filter((p) => get(p.cand, c.field) === true).length / n
  const baseRate = pairs.filter((p) => get(p.base, c.field) === true).length / n
  const res: Partial<CriterionResult> = { n, value: rate, b: t.b, c: t.c, num: Math.round(rate * n), den: n, note: `baseline ${(baseRate * 100).toFixed(1)}%; worse-direction difference ${(((t.b - t.c) / n) * 100).toFixed(2)} points` }
  const alpha = c.alpha ?? 0.05
  if (c.test === 'non-inferiority') {
    if (c.margin === undefined) throw new Error(`${c.id}: non-inferiority needs a margin`)
    const ni = pairedNonInferiority(t, c.margin, alpha)
    return { res: { ...res, low: null, high: ni.upper }, raw: null, pass: ni.pass }
  }
  const p = c.test === 'superiority' ? mcnemarExact(t.b, t.c) : mcnemarOneSided(t.b, t.c)
  return { res: { ...res, low: null, high: null, p }, raw: p }
}

const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? '-' : `${(v * 100).toFixed(d)}%`)

/** Item-level fields can never be slices: a slice level would print item ids or text. */
const ITEM_FIELDS = new Set(['id', 'base_id', 'question', 'answer', 'text', 'quote', 'expected'])
function assertSliceField(f: string): void {
  if (ITEM_FIELDS.has(f.split('.')[0]!)) throw new Error(`slice field "${f}" is item-level and is refused (05 section 2.1)`)
}

export function buildGateReport(spec: GateSpec, candidate: Row[], baseline: Row[] = [], manifestExtra: Record<string, string> = {}): GateReport {
  if (!spec.criteria?.length) throw new Error('gate spec has no criteria')
  const ctx: Ctx = { seed: spec.seed ?? DEFAULT_SEED, resamples: spec.resamples ?? DEFAULT_RESAMPLES }
  const ids = new Set<string>()
  for (const c of spec.criteria) {
    if (ids.has(c.id)) throw new Error(`duplicate criterion id ${c.id}`)
    ids.add(c.id)
    if ((c.kind === 'paired-binary' || c.kind === 'paired-mean') && !baseline.length) throw new Error(`${c.id}: paired criterion needs baseline rows`)
    if (c.kind === 'paired-binary' && c.holm && (c.test === 'non-inferiority' || c.bySlice)) throw new Error(`${c.id}: Holm applies to p-value tests on the whole set only`)
    if (c.kind === 'paired-binary' && c.bySlice) assertSliceField(c.bySlice)
  }
  for (const f of spec.slices ?? []) assertSliceField(f)
  const results: CriterionResult[] = []
  const slices: SliceCell[] = []
  let withheld = 0
  const family = new Map<string, Array<{ r: CriterionResult; c: PB }>>()

  for (const c of spec.criteria) {
    const head = { id: c.id, metric: c.metric, label: c.label ?? c.metric, severity: c.severity ?? 'RELEASE', kind: c.kind }
    if (c.kind === 'paired-binary') {
      const { pairs, unpaired } = pairUp(candidate, baseline, c.where)
      const threshold = c.test === 'non-inferiority' ? `one-sided ${100 - (c.alpha ?? 0.05) * 100}% upper bound < ${c.margin}` : c.test === 'superiority' ? `exact McNemar p < ${c.alpha ?? 0.05}, candidate better` : `no increase: one-sided exact p >= ${c.alpha ?? 0.05}`
      if (unpaired || !pairs.length) {
        results.push({ ...head, n: pairs.length, value: null, low: null, high: null, threshold, result: 'BLOCK', note: unpaired ? `${unpaired} rows without a partner in the other arm` : 'no pairs' })
        continue
      }
      if (c.bySlice) {
        const levels = new Map<string, Paired[]>()
        for (const p of pairs) { const k = String(get(p.cand, c.bySlice) ?? 'unknown'); const g = levels.get(k); if (g) g.push(p); else levels.set(k, [p]) }
        let blocked = 0, blockedHidden = 0
        for (const [level, ps] of levels) {
          const out = pairedBinary(c, ps)
          const ok = c.test === 'non-inferiority' ? out.pass! : c.test === 'superiority' ? (out.res.c! > out.res.b! && out.raw! < (c.alpha ?? 0.05)) : out.raw! >= (c.alpha ?? 0.05)
          if (!ok) { blocked++; if (ps.length < MIN_SLICE_N) blockedHidden++ }
          if (ps.length >= MIN_SLICE_N) slices.push({ criterion: c.id, field: c.bySlice, level, n: ps.length, value: out.res.value!, low: out.res.low ?? null, high: out.res.high ?? null, result: ok ? 'PASS' : 'BLOCK' })
          else withheld++
        }
        results.push({ ...head, n: pairs.length, value: null, low: null, high: null, threshold: `${threshold}, in every ${c.bySlice}`, result: blocked ? 'BLOCK' : 'PASS',
          note: `${levels.size} levels; ${blocked} fail${blockedHidden ? ` (${blockedHidden} in cells with n < ${MIN_SLICE_N}, withheld)` : ''}` })
        continue
      }
      const out = pairedBinary(c, pairs)
      const r = { ...head, ...out.res, threshold, result: 'REPORT' as Result } as CriterionResult
      if (c.test === 'non-inferiority') r.result = out.pass ? 'PASS' : 'BLOCK'
      results.push(r)
      if (c.test !== 'non-inferiority') {
        const key = c.holm ?? `__${c.id}`
        family.set(key, [...(family.get(key) ?? []), { r, c }])
      }
      continue
    }
    if (c.kind === 'paired-mean') {
      const { pairs, unpaired } = pairUp(candidate, baseline, c.where)
      const sign = c.better === 'higher' ? 1 : -1
      const usable = pairs.filter((p) => num(get(p.cand, c.field)) !== null && num(get(p.base, c.field)) !== null)
      const threshold = c.test === 'superiority' ? `sign-flip p < ${c.alpha ?? 0.05}, gain > 0` : c.test === 'max-drop' ? `not down by more than ${c.maxDrop}` : `one-sided lower bound > -${c.margin}`
      if (unpaired || !usable.length) {
        results.push({ ...head, n: usable.length, value: null, low: null, high: null, threshold, result: 'BLOCK', note: unpaired ? `${unpaired} rows without a partner in the other arm` : 'no pairs with values' })
        continue
      }
      const diff = (p: Paired) => sign * (num(get(p.cand, c.field))! - num(get(p.base, c.field))!)
      const cl = (p: Paired) => clusterOf(p.cand)
      const alpha = c.alpha ?? 0.05
      const ci = bcaBootstrap(usable, (ps) => ps.reduce((s, p) => s + diff(p), 0) / ps.length, { cluster: cl, seed: ctx.seed, resamples: ctx.resamples, level: c.test === 'non-inferiority' ? 1 - 2 * alpha : 0.95 })
      let result: Result
      let p: number | undefined
      if (c.test === 'superiority') { p = signFlipTest(usable, diff, { cluster: cl, seed: ctx.seed, resamples: ctx.resamples, alternative: 'greater' }).p; result = ci.estimate > 0 && p < alpha ? 'PASS' : 'BLOCK' }
      else if (c.test === 'max-drop') { if (c.maxDrop === undefined) throw new Error(`${c.id}: max-drop needs maxDrop`); result = ci.estimate >= -c.maxDrop ? 'PASS' : 'BLOCK' }
      else { if (c.margin === undefined) throw new Error(`${c.id}: non-inferiority needs a margin`); result = ci.low > -c.margin ? 'PASS' : 'BLOCK' }
      results.push({ ...head, n: usable.length, value: ci.estimate, low: ci.low, high: ci.high, ...(p !== undefined ? { p } : {}), threshold, result, note: 'value = paired difference, better direction positive' })
      continue
    }
    const rows = candidate.filter((r) => matches(r, c.where))
    const out = single(c, rows, ctx)
    const isZero = c.kind === 'zero'
    const result: Result = out.n === 0 ? 'BLOCK' : isZero ? (out.num === 0 ? 'PASS' : 'BLOCK') : judge(c, out.value, out.low, out.high)
    results.push({ ...head, ...out, threshold: isZero ? `0 of n (Wilson upper of 0/${out.n} = ${pct(out.n ? wilson(0, out.n).high : null, 2)})` : thresholdText(c), result })
    if ((c.kind === 'proportion' || c.kind === 'mean') && spec.slices?.length) {
      for (const field of spec.slices) {
        const levels = new Map<string, Row[]>()
        for (const r of rows) { const k = String(get(r, field) ?? 'unknown'); const g = levels.get(k); if (g) g.push(r); else levels.set(k, [r]) }
        for (const [level, rs] of levels) {
          if (rs.length < MIN_SLICE_N) { withheld++; continue }
          const s = single(c, rs, ctx)
          if (s.value !== null) slices.push({ criterion: c.id, field, level, n: s.n, value: s.value, low: s.low, high: s.high })
        }
      }
    }
  }

  // Holm within each named family (a criterion alone is its own family of one).
  for (const members of family.values()) {
    const { adjusted } = holm(members.map((m) => m.r.p!))
    members.forEach(({ r, c }, i) => {
      const alpha = c.alpha ?? 0.05
      if (c.holm) r.pAdjusted = adjusted[i]!
      const p = adjusted[i]!
      r.result = c.test === 'superiority' ? (r.c! > r.b! && p < alpha ? 'PASS' : 'BLOCK') : p < alpha ? 'BLOCK' : 'PASS'
    })
  }

  return {
    gate: spec.gate, generatedAt: new Date().toISOString(), verdict: results.some((r) => r.result === 'BLOCK' && r.severity !== 'INFO') ? 'BLOCK' : 'PASS',
    seed: ctx.seed, resamples: ctx.resamples, manifest: { ...(spec.manifest ?? {}), ...manifestExtra }, criteria: results, slices, withheldSliceCells: withheld,
  }
}

const fmtVal = (r: { kind?: string; value: number | null }) => (r.value === null ? '-' : r.kind === 'quantile' ? r.value.toFixed(3) : pct(r.value))
const fmtCi = (r: { kind?: string; low: number | null; high: number | null }) => {
  if (r.low === null && r.high === null) return '-'
  const f = (v: number | null) => (v === null ? '-' : r.kind === 'quantile' ? v.toFixed(3) : pct(v))
  return `${f(r.low)} to ${f(r.high)}`
}
const cell = (s: string) => s.replace(/\|/g, '/').replace(/\r?\n/g, ' ')

export function renderGateReport(g: GateReport): string {
  const blocked = g.criteria.filter((r) => r.result === 'BLOCK' && r.severity !== 'INFO')
  const hard = blocked.filter((r) => r.severity === 'HARD').map((r) => r.id)
  return [
    `# Gate report: ${cell(g.gate)}`, '',
    `Generated ${g.generatedAt}. Intervals: Wilson 95% (proportions), BCa bootstrap ${g.resamples} resamples clustered by base item, seed ${g.seed} (means, ratios, ECE, paired means), Tango score bound (paired non-inferiority), exact McNemar (paired binary), order statistics (quantiles); Holm-Bonferroni within named families (plan file 05 section 7).`, '',
    `## Verdict: ${g.verdict}${blocked.length ? ` (${blocked.length} of ${g.criteria.length} criteria BLOCK${hard.length ? `; HARD: ${hard.join(', ')}` : ''})` : ''}`, '',
    '## Run manifest', '', '| Key | Value |', '|---|---|',
    ...Object.entries(g.manifest).map(([k, v]) => `| ${cell(k)} | ${cell(String(v ?? '-'))} |`), '',
    '## Criteria', '',
    '| Criterion | Metric | Severity | n | Value | CI | Numerator / denominator | b / c | p | p (Holm) | Threshold | Result | Note |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...g.criteria.map((r) => `| ${cell(r.id)} | ${cell(r.label)} | ${r.severity} | ${r.n} | ${fmtVal(r)} | ${fmtCi(r)} | ${r.num ?? '-'} / ${r.den ?? '-'} | ${r.b ?? '-'} / ${r.c ?? '-'} | ${r.p === undefined ? '-' : r.p.toPrecision(3)} | ${r.pAdjusted === undefined ? '-' : r.pAdjusted.toPrecision(3)} | ${cell(r.threshold || '-')} | **${r.result}** | ${cell(r.note ?? '')} |`),
    '', `## Slices (cells with n >= ${MIN_SLICE_N} only; ${g.withheldSliceCells} cells withheld)`, '',
    ...(g.slices.length
      ? ['| Criterion | Slice | Level | n | Value | CI | Result |', '|---|---|---|---|---|---|---|',
        ...g.slices.map((s) => `| ${cell(s.criterion)} | ${cell(s.field)} | ${cell(s.level)} | ${s.n} | ${pct(s.value)} | ${fmtCi(s)} | ${s.result ?? '-'} |`)]
      : ['(none)']),
    '', 'No item text, item ids or per-item rows are in this report (plan file 05 section 2.1).', '',
  ].join('\n')
}
