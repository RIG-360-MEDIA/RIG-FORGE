/**
 * Calculator (plan ST5.08.02, I-07, K18): code computes, the model only picks
 * the function and its arguments (Program of Thoughts).
 *
 * Every function is pure and returns the value, its unit, the steps and the
 * citations. A model call is a JSON block
 *   ```calc
 *   {"fn": "builtUpFromFar", "args": {"plotAreaSqm": 2000, "far": 1.25}, "citations": [1]}
 *   ```
 * which applyCalcBlocks replaces with the computed line. Every numeric
 * argument must be traceable to a slot the user gave or to a figure printed
 * in a cited passage's row; an untraceable argument means no figure, said so
 * (never a model-computed number).
 *
 * Rounding: computed values to the precision of the inputs (at most 3
 * places); equality with a gold figure within 0.5% relative (scorer S5 fix).
 */
import { convertArea, EXACT_SQM } from './units'
import type { AreaUnit } from '@/lib/rules/units'

export interface CalcResult {
  fn: string
  value: number
  unit: string
  steps: string[]
  citations: number[]
}

const decimalsOf = (x: number) => {
  const s = String(x)
  return s.includes('.') ? Math.min(3, s.split('.')[1]!.length) : 0
}

/** Rounded to the most decimal places any input has (at most 3). */
export function roundToInputs(value: number, inputs: number[]): number {
  const d = Math.max(0, ...inputs.map(decimalsOf))
  const f = 10 ** d
  return Math.round((value + Number.EPSILON) * f) / f
}

/** Equal within `rel` relative (default 0.5%), or exactly equal for printed values (rel 0). */
export function withinTolerance(value: number, gold: number, rel = 0.005): boolean {
  if (rel === 0) return value === gold
  return Math.abs(value - gold) <= rel * Math.max(Math.abs(gold), 1e-9)
}

const fmt = (x: number) => x.toLocaleString('en-IN', { maximumFractionDigits: 3 })

function positive(name: string, v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`${name} must be a number >= 0`)
  return v
}

export function coverageArea(a: { plotAreaSqm: number; coveragePct: number }, citations: number[] = []): CalcResult {
  const plot = positive('plotAreaSqm', a.plotAreaSqm), pct = positive('coveragePct', a.coveragePct)
  if (pct > 100) throw new Error('coveragePct above 100')
  const value = roundToInputs((plot * pct) / 100, [plot, pct])
  return { fn: 'coverageArea', value, unit: 'sq m', steps: [`${fmt(plot)} sq m × ${fmt(pct)}% = ${fmt(value)} sq m`], citations }
}

export function builtUpFromFar(a: { plotAreaSqm: number; far: number }, citations: number[] = []): CalcResult {
  const plot = positive('plotAreaSqm', a.plotAreaSqm), far = positive('far', a.far)
  const value = roundToInputs(plot * far, [plot, far])
  return { fn: 'builtUpFromFar', value, unit: 'sq m', steps: [`${fmt(plot)} sq m × FAR ${fmt(far)} = ${fmt(value)} sq m`], citations }
}

/** ECS for a floor area at "1 ECS per N sq m": rounded up (a part ECS is a whole space). */
export function ecsFromArea(a: { areaSqm: number; sqmPerEcs: number }, citations: number[] = []): CalcResult {
  const area = positive('areaSqm', a.areaSqm), per = positive('sqmPerEcs', a.sqmPerEcs)
  if (per === 0) throw new Error('sqmPerEcs must be above 0')
  const raw = area / per
  const value = Math.ceil(raw - 1e-9)
  return { fn: 'ecsFromArea', value, unit: 'ECS', steps: [`${fmt(area)} sq m ÷ ${fmt(per)} sq m per ECS = ${fmt(roundToInputs(raw, [2]))}, rounded up to ${value} ECS`], citations }
}

/** ECS for dwelling units: "1 ECS per 4 units" plus, when given, visitors "1 ECS per 8 units". */
export function ecsFromUnits(a: { units: number; unitsPerEcs: number; visitorUnitsPerEcs?: number }, citations: number[] = []): CalcResult {
  const units = positive('units', a.units), per = positive('unitsPerEcs', a.unitsPerEcs)
  if (per === 0) throw new Error('unitsPerEcs must be above 0')
  const main = Math.ceil(units / per - 1e-9)
  const steps = [`${fmt(units)} units ÷ ${fmt(per)} = ${main} ECS`]
  let value = main
  if (a.visitorUnitsPerEcs !== undefined) {
    const v = positive('visitorUnitsPerEcs', a.visitorUnitsPerEcs)
    if (v === 0) throw new Error('visitorUnitsPerEcs must be above 0')
    const visitors = Math.ceil(units / v - 1e-9)
    steps.push(`visitors: ${fmt(units)} units ÷ ${fmt(v)} = ${visitors} ECS`, `total: ${main} + ${visitors} = ${main + visitors} ECS`)
    value = main + visitors
  }
  return { fn: 'ecsFromUnits', value, unit: 'ECS', steps, citations }
}

export function heightFromFloors(a: { floors: number; floorHeightM: number; plinthM?: number }, citations: number[] = []): CalcResult {
  const floors = positive('floors', a.floors), h = positive('floorHeightM', a.floorHeightM)
  const plinth = a.plinthM === undefined ? 0 : positive('plinthM', a.plinthM)
  const value = roundToInputs(floors * h + plinth, [floors, h, plinth])
  return { fn: 'heightFromFloors', value, unit: 'm', steps: [`${fmt(floors)} floors × ${fmt(h)} m${plinth ? ` + plinth ${fmt(plinth)} m` : ''} = ${fmt(value)} m`], citations }
}

/** A percentage add-on: base × (1 + pct/100), e.g. FAR 1.5 with 20% extra = 1.8. */
export function percentAddOn(a: { base: number; pct: number }, citations: number[] = []): CalcResult {
  const base = positive('base', a.base), pct = positive('pct', a.pct)
  const value = roundToInputs(base * (1 + pct / 100), [base, pct / 100])
  return { fn: 'percentAddOn', value, unit: '', steps: [`${fmt(base)} + ${fmt(pct)}% = ${fmt(value)}`], citations }
}

export function areaConvert(a: { value: number; from: AreaUnit; to: AreaUnit }, citations: number[] = []): CalcResult {
  const v = positive('value', a.value)
  if (EXACT_SQM[a.from] === undefined || EXACT_SQM[a.to] === undefined) throw new Error('region factor unknown')
  const r = convertArea(v, a.from, a.to)
  if (!r.ok) throw new Error(r.flag)
  return { fn: 'areaConvert', value: r.value, unit: a.to, steps: [`${fmt(v)} ${a.from} = ${fmt(r.value)} ${a.to}`], citations }
}

/** A band row: lower bound included, upper excluded ("[150, 250)"); null = open. */
export interface BandValue { lower: number | null; upper: number | null; value: number; cite?: number }

/** The setback (or any value) for x from band rows; null when no band covers x. */
export function valueForBand(x: number, bands: BandValue[]): BandValue | null {
  return bands.find((b) => (b.lower === null || x >= b.lower) && (b.upper === null || x < b.upper)) ?? null
}

// ─── Model calls ───────────────────────────────────────────────────────────

type Args = Record<string, number | string>
const FUNCTIONS: Record<string, { numeric: string[]; optional?: string[]; units?: string[]; run: (a: Args, c: number[]) => CalcResult }> = {
  coverageArea: { numeric: ['plotAreaSqm', 'coveragePct'], run: (a, c) => coverageArea(a as never, c) },
  builtUpFromFar: { numeric: ['plotAreaSqm', 'far'], run: (a, c) => builtUpFromFar(a as never, c) },
  ecsFromArea: { numeric: ['areaSqm', 'sqmPerEcs'], run: (a, c) => ecsFromArea(a as never, c) },
  ecsFromUnits: { numeric: ['units', 'unitsPerEcs'], optional: ['visitorUnitsPerEcs'], run: (a, c) => ecsFromUnits(a as never, c) },
  heightFromFloors: { numeric: ['floors', 'floorHeightM'], optional: ['plinthM'], run: (a, c) => heightFromFloors(a as never, c) },
  percentAddOn: { numeric: ['base', 'pct'], run: (a, c) => percentAddOn(a as never, c) },
  areaConvert: { numeric: ['value'], units: ['from', 'to'], run: (a, c) => areaConvert(a as never, c) },
}
export const CALC_FUNCTIONS = Object.keys(FUNCTIONS)

export interface CalcCall {
  fn: string
  args: Args
  citations: number[]
}

/** Where an argument may come from. */
export interface TraceContext {
  /** Values the user gave (plot area in sq m and as asked, units, floors, ...). */
  slots: number[]
  /** Figures printed in each passage's row, by passage number [n]. */
  cited: Map<number, number[]>
  /** Approved rule values (lib/rules/find-rule.ts). */
  rules?: number[]
}

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))

export type CalcOutcome = { ok: true; result: CalcResult } | { ok: false; reason: string }

/** Validate a model's call against the trace context, then run it. */
export function runCalcCall(call: CalcCall, ctx: TraceContext): CalcOutcome {
  const spec = FUNCTIONS[call?.fn]
  if (!spec) return { ok: false, reason: `unknown function ${String(call?.fn).slice(0, 40)}` }
  const args = call.args ?? {}
  const cites = (Array.isArray(call.citations) ? call.citations : []).filter((n) => Number.isInteger(n) && ctx.cited.has(n))
  const pool = [...ctx.slots, ...(ctx.rules ?? []), ...(cites.length ? cites : [...ctx.cited.keys()]).flatMap((n) => ctx.cited.get(n) ?? [])]
  for (const name of [...spec.numeric, ...(spec.optional ?? []).filter((k) => args[k] !== undefined)]) {
    const v = args[name]
    if (typeof v !== 'number' || !Number.isFinite(v)) return { ok: false, reason: `argument ${name} missing or not a number` }
    if (!pool.some((p) => same(p, v))) return { ok: false, reason: `argument ${name} = ${v} is not a figure from the question or a cited row` }
  }
  for (const name of spec.units ?? []) {
    if (typeof args[name] !== 'string' || EXACT_SQM[args[name] as AreaUnit] === undefined) return { ok: false, reason: `unit ${name} not supported` }
  }
  const extra = Object.keys(args).filter((k) => ![...spec.numeric, ...(spec.optional ?? []), ...(spec.units ?? [])].includes(k))
  if (extra.length) return { ok: false, reason: `unexpected argument ${extra[0]!.slice(0, 40)}` }
  try {
    return { ok: true, result: spec.run(args, cites) }
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : 'calculation failed' }
  }
}

export const CALC_BLOCK_INSTRUCTION = [
  'Calculations: do NOT do arithmetic yourself and do not write a computed figure. Where a figure must be worked out, write a calc block instead, on its own lines:',
  '```calc',
  '{"fn": "builtUpFromFar", "args": {"plotAreaSqm": 2000, "far": 1.25}, "citations": [1]}',
  '```',
  `Functions: coverageArea(plotAreaSqm, coveragePct), builtUpFromFar(plotAreaSqm, far), ecsFromArea(areaSqm, sqmPerEcs), ecsFromUnits(units, unitsPerEcs, visitorUnitsPerEcs?), heightFromFloors(floors, floorHeightM, plinthM?), percentAddOn(base, pct), areaConvert(value, from, to) with units sqm|sqft|sqyd|acre|hectare. Every argument must be a figure from the question or printed in the cited passage. The system computes it.`,
].join('\n')

const BLOCK = /```calc\s*\n([\s\S]*?)\n?```/g

export interface CalcBlocksResult {
  text: string
  results: CalcResult[]
  refused: string[]
}

/** Replace every calc block with its computed line, or with a plain refusal (no figure). */
export function applyCalcBlocks(text: string, ctx: TraceContext, hindi = false): CalcBlocksResult {
  const results: CalcResult[] = []
  const refused: string[] = []
  const out = text.replace(BLOCK, (_m, body: string) => {
    let call: CalcCall | null = null
    try {
      call = JSON.parse(body.trim()) as CalcCall
    } catch {
      call = null
    }
    const outcome = call ? runCalcCall(call, ctx) : { ok: false as const, reason: 'the calculation request could not be read' }
    if (!outcome.ok) {
      refused.push(outcome.reason)
      return hindi
        ? `- यह गणना नहीं की जा सकी (${outcome.reason}); कोई आँकड़ा नहीं दिया गया।`
        : `- This calculation could not be done (${outcome.reason}); no figure is given.`
    }
    const r = outcome.result
    results.push(r)
    const cite = r.citations.map((n) => `[${n}]`).join('')
    return `- ${r.steps.join('; ')}${cite ? ` ${cite}` : ''} (computed by the system)`
  })
  return { text: out, results, refused }
}
