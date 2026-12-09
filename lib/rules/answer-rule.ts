/**
 * Answer a numeric bylaw question from the rules database (gap D1, RC8):
 * the figure comes from a verified row, cited to its page; nothing is read
 * from a model. Any doubt (no row, a missing input, rows that disagree, one
 * of several parameters unresolved) returns 'none' and the normal path runs.
 *
 * answerFromRows is pure (tested on hand cases); ruleAnswer loads the rows.
 */
import { findRule, type Band, type RuleParameter, type RuleRow } from './find-rule'
import type { RuleLookupPlan } from './question'

export type RuleAnswerResult =
  | { kind: 'answer'; rows: RuleRow[]; text: string }
  | { kind: 'none'; reason: string }

const LABEL: Record<RuleParameter, string> = {
  far: 'FAR', far_max: 'Maximum FAR', ground_coverage: 'Ground coverage', setback_front: 'Front setback', setback_rear: 'Rear setback',
  setback_side1: 'Side setback (side 1)', setback_side2: 'Side setback (side 2)', height: 'Building height',
  floors: 'Floors', parking: 'Parking', other: 'Value',
}
const UNIT: Record<string, string> = { ratio: '', percent: '%', m: ' m', count: '', storeys: ' storeys', none: '' }

function bandText(b: Band | null, unit: string): string {
  if (!b) return ''
  const n = (x: number) => x.toLocaleString('en-IN', { maximumFractionDigits: 2 })
  if (b.lower !== null && b.upper !== null && b.lower > 0) return `${b.lowerInclusive ? '' : 'above '}${n(b.lower)} to ${b.upperInclusive ? '' : 'under '}${n(b.upper)} ${unit}`
  if (b.upper !== null) return `${b.upperInclusive ? 'up to' : 'under'} ${n(b.upper)} ${unit}`
  if (b.lower !== null) return `${b.lowerInclusive ? '' : 'above '}${n(b.lower)} ${unit}${b.lowerInclusive ? ' and above' : ''}`
  return ''
}

export function valueOf(r: RuleRow): string {
  if (r.parameter === 'parking' && r.valueText) return r.valueText
  const v = r.printed ?? (r.value !== null ? String(r.value) : r.valueText ?? '')
  return `${v}${r.value !== null ? UNIT[r.unitSi] ?? '' : ''}`
}

/** Several rows fit and disagree: keep those whose sub-use is the one the question names. */
function bySubUse(rows: RuleRow[], useWords: string[]): RuleRow[] {
  const ws = useWords.map((w) => w.toLowerCase()).filter((w) => w.length >= 4)
  if (!ws.length) return []
  return rows.filter((r) => ws.some((w) => (r.subUse ?? '').toLowerCase().includes(w)))
}

function oneValue(rows: RuleRow[]): RuleRow | null {
  if (!rows.length) return null
  const vals = new Set(rows.map((r) => (r.value !== null ? String(r.value) : r.valueText)))
  return vals.size === 1 ? rows[0]! : null
}

/**
 * The rows for one parameter. "Maximum FAR" where no document prints a base
 * and a maximum FAR for the use is the plain FAR column (never a base FAR).
 */
function rowsFor(rowsByParameter: Map<RuleParameter, RuleRow[]>, parameter: RuleParameter, useType: string): RuleRow[] {
  const own = rowsByParameter.get(parameter) ?? []
  if (parameter !== 'far_max' || own.some((r) => r.useType === useType)) return own
  return (rowsByParameter.get('far') ?? []).filter((r) => r.useType === useType && !/\bbas(?:e|ic)\b/i.test(r.columnLabel ?? ''))
}

export function answerFromRows(rowsByParameter: Map<RuleParameter, RuleRow[]>, plan: RuleLookupPlan, date?: string): RuleAnswerResult {
  const found: RuleRow[] = []
  for (const parameter of plan.parameters) {
    // A question about hill areas is answered only by rows marked for hills:
    // an unmarked (general) table is the plains rule.
    const all = rowsFor(rowsByParameter, parameter, plan.useType)
    // A row for built-up (or non-built-up) areas answers only a question
    // that names that area; a row naming no area covers both.
    const rows = (plan.terrain === 'hills' ? all.filter((r) => r.terrain === 'hills') : all)
      .filter((r) => !r.areaType || !plan.areaType || r.areaType === plan.areaType)
    const a = findRule(rows, { parameter: rows[0]?.parameter ?? parameter, useType: plan.useType, plotAreaSqm: plan.plotAreaSqm, roadWidthM: plan.roadWidthM, terrain: plan.terrain, date })
    const row = a.kind === 'rule' ? a.row : a.kind === 'conflict' ? oneValue(bySubUse(a.rows, plan.useWords)) : null
    if (row && row.areaType && !plan.areaType) return { kind: 'none', reason: `${parameter}: the row is for ${row.areaType} areas only; the question names no area` }
    if (row) {
      found.push(row)
      continue
    }
    return { kind: 'none', reason: `${parameter}: ${a.kind}${a.kind === 'no_rule' ? ` (${a.reason})` : ''}` }
  }
  // All from one document: a mix would cite two instruments for one answer.
  if (new Set(found.map((r) => r.documentId)).size > 1) return { kind: 'none', reason: 'rows from several documents' }
  return { kind: 'answer', rows: found, text: ruleAnswerText(found) }
}

export function ruleAnswerText(rows: RuleRow[]): string {
  const r0 = rows[0]!
  const where = [r0.tableLabel, r0.subUse ? `row "${r0.subUse}"` : null].filter(Boolean).join(', ')
  const conds = [bandText(r0.plotArea, 'sq m plot'), bandText(r0.roadWidth, 'm road'), r0.terrain ? `${r0.terrain} areas` : '',
    r0.areaType ? `${r0.areaType === 'built_up' ? 'built-up' : 'non-built-up'} areas` : '']
    .filter(Boolean).join(', ')
  const lines = rows.map((r) => `- ${r.columnLabel?.trim() || LABEL[r.parameter]}: **${valueOf(r)}**`)
  return [
    `As per **${r0.documentName}**${where ? ` (${where})` : ''}, page ${r0.page}, for ${r0.useType.replace('_', ' ')} use${conds ? ` (${conds})` : ''}:`,
    ...lines,
    '',
    `Row as printed: "${r0.originalText}"`,
  ].join('\n')
}
