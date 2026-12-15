/**
 * Rules review (plan S1.5.2; gap D1): checks for rule rows an admin adds or
 * edits before they reach the database. The database still decides overlap
 * and immutability (Rule_guard trigger, 2026-12-08-rag-rules.sql); this file
 * catches input mistakes early and turns bands into numrange literals.
 *
 * Bands: plot area in square metres and road width in metres, as [lo,hi):
 * lo included, hi not; an empty side is open ("250 and above" = [250,)).
 * No band at all = any plot / any road.
 */
import type { RuleParameter } from './find-rule'

export const PARAMETERS: readonly RuleParameter[] = [
  'far', 'far_max', 'ground_coverage', 'setback_front', 'setback_rear', 'setback_side1', 'setback_side2', 'height', 'floors', 'parking', 'other',
]
export const UNITS_SI = ['ratio', 'percent', 'm', 'count', 'storeys', 'none'] as const
export const TERRAINS = ['plains', 'hills'] as const

/** Postgres numrange literal for a band, or null for "any". */
export type RangeLiteral = string | null

const NUM = '(-?\\d+(?:\\.\\d+)?)'
const RANGE = new RegExp(`^([\\[(])\\s*${NUM}?\\s*,\\s*${NUM}?\\s*([\\])])$`)

/**
 * A band from the form ({lo, hi} as [lo,hi)), or a numrange literal typed
 * as such ('[150,250)', '(9,18]'). Empty = any.
 */
export function parseBand(raw: unknown, label: string): { ok: true; value: RangeLiteral } | { ok: false; error: string } {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: null }
  if (typeof raw === 'string') {
    const m = RANGE.exec(raw.trim())
    if (!m) return { ok: false, error: `${label}: write the band as [lo,hi), e.g. [150,250) or [250,)` }
    const [, open, lo, hi, close] = m
    if (lo === undefined && hi === undefined) return { ok: true, value: null }
    if (lo !== undefined && hi !== undefined && Number(lo) >= Number(hi)) return { ok: false, error: `${label}: the lower end must be below the upper end` }
    if ((lo !== undefined && Number(lo) < 0) || (hi !== undefined && Number(hi) < 0)) return { ok: false, error: `${label}: no negative values` }
    return { ok: true, value: `${lo === undefined ? '(' : open}${lo ?? ''},${hi ?? ''}${hi === undefined ? ')' : close}` }
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const { lo, hi } = raw as { lo?: unknown; hi?: unknown }
    const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))
    const l = num(lo)
    const h = num(hi)
    if ((l !== null && !Number.isFinite(l)) || (h !== null && !Number.isFinite(h))) return { ok: false, error: `${label}: band ends must be numbers` }
    if (l === null && h === null) return { ok: true, value: null }
    if ((l !== null && l < 0) || (h !== null && h < 0)) return { ok: false, error: `${label}: no negative values` }
    if (l !== null && h !== null && l >= h) return { ok: false, error: `${label}: the lower end must be below the upper end` }
    return { ok: true, value: `${l === null ? '(' : '['}${l ?? ''},${h ?? ''})` }
  }
  return { ok: false, error: `${label}: not a band` }
}

/** A band for display: '[150,250)' -> '150 to under 250', '[250,)' -> '250 and above'. */
export function describeBand(lit: RangeLiteral, unit: string): string {
  if (!lit) return 'any'
  const m = RANGE.exec(lit)
  if (!m) return lit
  const [, open, lo, hi, close] = m
  if (lo !== undefined && hi !== undefined) return `${open === '[' ? '' : 'over '}${lo} to ${close === ']' ? '' : 'under '}${hi} ${unit}`
  if (lo !== undefined) return `${open === '[' ? '' : 'over '}${lo} ${unit}${open === '[' ? ' and above' : ''}`
  if (hi !== undefined) return `${close === ']' ? 'up to ' : 'under '}${hi} ${unit}`
  return 'any'
}

export interface RuleInput {
  ruleTableId: string | null
  parameter: RuleParameter
  useType: string
  terrain: 'plains' | 'hills' | null
  plotAreaRange: RangeLiteral
  roadWidthRange: RangeLiteral
  value: number | null
  valueText: string | null
  unitPrinted: string | null
  unitSi: (typeof UNITS_SI)[number]
  page: number
  originalText: string
  originalLanguage: string | null
  effectiveFrom: string | null
  effectiveTo: string | null
  otherConditions: Record<string, unknown> | null
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t ? t.slice(0, max) : null
}

/** Check a whole rule row (new, or the merged result of an edit). */
export function validateRule(input: Record<string, unknown>): { ok: true; value: RuleInput } | { ok: false; error: string } {
  const parameter = input.parameter as RuleParameter
  if (!PARAMETERS.includes(parameter)) return { ok: false, error: `parameter must be one of ${PARAMETERS.join(', ')}` }
  const useType = text(input.useType, 60)?.toLowerCase()
  if (!useType) return { ok: false, error: 'use is required (e.g. residential)' }
  const terrain = input.terrain === null || input.terrain === undefined || input.terrain === '' ? null : input.terrain
  if (terrain !== null && !(TERRAINS as readonly unknown[]).includes(terrain)) return { ok: false, error: 'terrain must be plains, hills or empty (both)' }
  const plot = parseBand(input.plotAreaRange, 'Plot band (sq m)')
  if (!plot.ok) return plot
  const road = parseBand(input.roadWidthRange, 'Road band (m)')
  if (!road.ok) return road
  const rawValue = input.value
  const value = rawValue === null || rawValue === undefined || rawValue === '' ? null : Number(rawValue)
  if (value !== null && (!Number.isFinite(value) || value < 0)) return { ok: false, error: 'value must be a number, 0 or more' }
  const valueText = text(input.valueText, 500)
  if (value === null && !valueText) return { ok: false, error: 'Give a value, or the text of the rule when it is not one number' }
  if (value !== null && (parameter === 'far' || parameter === 'far_max') && value > 20) return { ok: false, error: 'FAR above 20 is not plausible; check the table' }
  if (value !== null && parameter === 'ground_coverage' && value > 100) return { ok: false, error: 'Ground coverage above 100% is not possible' }
  const unitSi = input.unitSi as RuleInput['unitSi']
  if (!(UNITS_SI as readonly string[]).includes(unitSi)) return { ok: false, error: `unit must be one of ${UNITS_SI.join(', ')}` }
  const page = Number(input.page)
  if (!Number.isInteger(page) || page < 1 || page > 5000) return { ok: false, error: 'page must be the PDF page number' }
  const originalText = text(input.originalText, 4000)
  if (!originalText) return { ok: false, error: 'Original text (the row as printed) is required' }
  const dates: Array<'effectiveFrom' | 'effectiveTo'> = ['effectiveFrom', 'effectiveTo']
  const d: Record<string, string | null> = {}
  for (const k of dates) {
    const v = input[k]
    if (v === null || v === undefined || v === '') { d[k] = null; continue }
    if (typeof v !== 'string' || !DATE.test(v) || new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) !== v) return { ok: false, error: `${k} must be a date (YYYY-MM-DD)` }
    d[k] = v
  }
  if (d.effectiveFrom && d.effectiveTo && d.effectiveFrom > d.effectiveTo) return { ok: false, error: 'effectiveFrom must be on or before effectiveTo' }
  const oc = input.otherConditions
  if (oc !== undefined && oc !== null && (typeof oc !== 'object' || Array.isArray(oc))) return { ok: false, error: 'otherConditions must be an object' }
  if (oc && JSON.stringify(oc).length > 2000) return { ok: false, error: 'otherConditions is too large' }
  const ruleTableId = text(input.ruleTableId, 100)
  return {
    ok: true,
    value: {
      ruleTableId, parameter, useType, terrain: terrain as RuleInput['terrain'],
      plotAreaRange: plot.value, roadWidthRange: road.value, value, valueText,
      unitPrinted: text(input.unitPrinted, 40), unitSi, page, originalText,
      originalLanguage: text(input.originalLanguage, 20),
      effectiveFrom: d.effectiveFrom ?? null, effectiveTo: d.effectiveTo ?? null,
      otherConditions: (oc as Record<string, unknown> | null | undefined) ?? null,
    },
  }
}

/**
 * The database's own words for a refused change (trigger or check), for the
 * admin. Prisma wraps them: 'Message: `ERROR: Overlaps an approved rule ...`'.
 */
export function databaseRefusal(err: unknown): string | null {
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  const quoted = /Message: `(?:ERROR:\s*)?([^`]+)`/.exec(msg)?.[1]
  if (quoted) return quoted.trim()
  const raised = /ERROR:\s*([^\n]+)/.exec(msg)?.[1]
  if (raised) return raised.trim()
  const check = /violates check constraint "([^"]+)"/.exec(msg)?.[1]
  if (check) return `The database refused this row (${check}).`
  return null
}

/** Ends of a [lo,hi) literal; null side = open. */
function ends(lit: RangeLiteral): { lo: number | null; hi: number | null } | null {
  if (!lit) return null
  const m = RANGE.exec(lit)
  if (!m) return null
  return { lo: m[2] === undefined ? null : Number(m[2]), hi: m[3] === undefined ? null : Number(m[3]) }
}

export interface BandRow {
  id: string
  parameter: string
  useType: string
  terrain: string | null
  roadWidthRange: RangeLiteral
  plotAreaRange: RangeLiteral
  reviewStatus: string
}

/**
 * Band continuity check for the review screen (plan S1.5.2): within one case
 * (parameter, use, terrain, road band), plot bands of the live rows (proposed
 * and approved) should follow on without gaps or overlaps. Warnings only: a
 * table may really leave a gap; the reviewer decides.
 */
export function bandWarnings(rows: readonly BandRow[]): string[] {
  const live = rows.filter((r) => r.reviewStatus === 'proposed' || r.reviewStatus === 'approved')
  const groups = new Map<string, BandRow[]>()
  for (const r of live) {
    const key = [r.parameter, r.useType, r.terrain ?? 'both', r.roadWidthRange ?? 'any road'].join(' | ')
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  const out: string[] = []
  for (const [key, list] of groups) {
    const banded = list.map((r) => ({ r, e: ends(r.plotAreaRange) })).filter((x) => x.e) as Array<{ r: BandRow; e: { lo: number | null; hi: number | null } }>
    if (banded.length < 2) continue
    banded.sort((a, b) => (a.e.lo ?? -Infinity) - (b.e.lo ?? -Infinity))
    for (let i = 1; i < banded.length; i++) {
      const prev = banded[i - 1]!.e
      const cur = banded[i]!.e
      if (prev.hi === null || (cur.lo !== null && prev.hi > cur.lo)) out.push(`${key}: plot bands overlap near ${cur.lo ?? 0} sq m`)
      else if (cur.lo !== null && prev.hi < cur.lo) out.push(`${key}: gap from ${prev.hi} to ${cur.lo} sq m`)
    }
  }
  return out
}
