/**
 * The typed rule lookup (gap D1, invariant I-4; plan S1.5.3). Given a case
 * (parameter, use, plot area in sq m, road width, terrain, date) and the
 * approved rule rows of the documents in force, return the ONE row that
 * applies with its citation, or say exactly why not: no row, a missing input
 * (which input), or rows that disagree. Never a 0 or a guess.
 *
 * Pure: rows are loaded by lib/rules/repository.ts (SQL), so this is tested
 * on hand cases.
 */

export type RuleParameter =
  | 'far' | 'far_max' | 'ground_coverage' | 'setback_front' | 'setback_rear' | 'setback_side1' | 'setback_side2'
  | 'height' | 'floors' | 'parking' | 'other'

/** A numeric band. lower/upper null = unbounded on that side. */
export interface Band {
  lower: number | null
  upper: number | null
  lowerInclusive: boolean
  upperInclusive: boolean
}

export interface RuleRow {
  id: string
  documentId: string
  documentName: string
  parameter: RuleParameter
  useType: string
  terrain: 'plains' | 'hills' | null
  plotArea: Band | null
  roadWidth: Band | null
  value: number | null
  valueText: string | null
  unitSi: string
  page: number
  originalText: string
  effectiveFrom: string | null // YYYY-MM-DD
  effectiveTo: string | null
  /** The row's own label when it names a sub-use ("Hospital", "Plotted"). */
  subUse?: string | null
  /** The table as printed ("Table 24 Development Controls for Different Uses"). */
  tableLabel?: string | null
  /** The value as printed ("1.80"), when it differs from the number. */
  printed?: string | null
  /** The column header the value sits under ("Base FAR"). */
  columnLabel?: string | null
  /** The row is for built-up (old) or non-built-up (new) areas only (UP 2025). */
  areaType?: AreaType | null
}

export type AreaType = 'built_up' | 'non_built_up'

export interface RuleQuery {
  parameter: RuleParameter
  useType: string
  plotAreaSqm?: number | null
  roadWidthM?: number | null
  terrain?: 'plains' | 'hills' | null
  date?: string // YYYY-MM-DD, default today
}

export type RuleAnswer =
  | { kind: 'rule'; row: RuleRow }
  | { kind: 'needs_input'; missing: Array<'plot_area' | 'road_width' | 'terrain'>; candidates: RuleRow[] }
  | { kind: 'conflict'; rows: RuleRow[] }
  | { kind: 'no_rule'; reason: string; nearest: RuleRow[] }

export function inBand(x: number, b: Band | null): boolean {
  if (!b) return true
  if (b.lower !== null && (b.lowerInclusive ? x < b.lower : x <= b.lower)) return false
  if (b.upper !== null && (b.upperInclusive ? x > b.upper : x >= b.upper)) return false
  return true
}

function inForce(r: RuleRow, date: string): boolean {
  return (!r.effectiveFrom || r.effectiveFrom <= date) && (!r.effectiveTo || date <= r.effectiveTo)
}

function distance(x: number, b: Band | null): number {
  if (!b) return 0
  if (b.lower !== null && x < b.lower) return b.lower - x
  if (b.upper !== null && x > b.upper) return x - b.upper
  return 0
}

export function findRule(rows: RuleRow[], q: RuleQuery): RuleAnswer {
  const date = q.date ?? new Date().toISOString().slice(0, 10)
  const useType = q.useType.trim().toLowerCase()
  let pool = rows.filter((r) => r.parameter === q.parameter && r.useType.toLowerCase() === useType && inForce(r, date))
  if (!pool.length) {
    return { kind: 'no_rule', reason: `no approved ${q.parameter} rule for ${useType} use in force on ${date}`, nearest: [] }
  }

  const missing: Array<'plot_area' | 'road_width' | 'terrain'> = []
  // Terrain: rows that split plains/hills need it.
  if (pool.some((r) => r.terrain)) {
    if (q.terrain) pool = pool.filter((r) => !r.terrain || r.terrain === q.terrain)
    else if (new Set(pool.map((r) => r.terrain)).size > 1) missing.push('terrain')
  }
  // Plot area: needed when rows have different plot bands.
  if (pool.some((r) => r.plotArea)) {
    if (q.plotAreaSqm !== null && q.plotAreaSqm !== undefined) {
      const fits = pool.filter((r) => inBand(q.plotAreaSqm!, r.plotArea))
      if (!fits.length) {
        const nearest = [...pool].sort((a, b) => distance(q.plotAreaSqm!, a.plotArea) - distance(q.plotAreaSqm!, b.plotArea)).slice(0, 2)
        return { kind: 'no_rule', reason: `no approved band covers a ${q.plotAreaSqm} sq m plot`, nearest }
      }
      pool = fits
    } else {
      missing.push('plot_area')
    }
  }
  // Road width: same.
  if (pool.some((r) => r.roadWidth)) {
    if (q.roadWidthM !== null && q.roadWidthM !== undefined) {
      const fits = pool.filter((r) => inBand(q.roadWidthM!, r.roadWidth))
      if (!fits.length) return { kind: 'no_rule', reason: `no approved band covers a ${q.roadWidthM} m road`, nearest: pool.slice(0, 2) }
      pool = fits
    } else if (new Set(pool.map((r) => JSON.stringify(r.roadWidth))).size > 1) {
      missing.push('road_width')
    }
  }

  if (missing.length) return { kind: 'needs_input', missing, candidates: pool.slice(0, 6) }
  if (pool.length === 1) return { kind: 'rule', row: pool[0]! }
  // Several rows fit: the same value from several documents is one answer;
  // different values are a conflict for a person to settle.
  const values = new Set(pool.map((r) => (r.value !== null ? String(r.value) : r.valueText)))
  if (values.size === 1) return { kind: 'rule', row: pool[0]! }
  return { kind: 'conflict', rows: pool }
}
