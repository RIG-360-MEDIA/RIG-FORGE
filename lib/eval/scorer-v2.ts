/**
 * Scorer v2 (plan ST0.03.02): fixes scorer defects S1-S10 of the 13 Dec
 * measurement audit. Selected with `eval-compare --scorer v2`; v1
 * (lib/eval/scorers.ts, eval-compare's outcome()) stays the default.
 *
 * Rules (eval/METRICS.md, eval/JUDGE-GUIDE-v2.md):
 * - The judge's verdict class decides the outcome (S1, S3). Deterministic
 *   checks only cross-check it and log `scorer_judge_conflict`.
 * - Without a judge verdict an answer is `unscored` (S9): a gold figure
 *   somewhere in the text is not a correct answer, and a phrase is not an
 *   abstention.
 * - The numeric check reads the judge's `stated_value` (the headline figure for
 *   the asked parameter), never every number in the answer (S2); units from
 *   eval/units-v2.json with aliases, unknown -> `unit_unknown` (S4); computed
 *   figures within 0.5% relative or the gold's rounding (S5); FAR printed x100
 *   accepted in both forms (S8).
 * - Success is per behaviour (05 section 3.3): a trap whose gold is an
 *   abstention succeeds on ABSTAIN-INFORMED (S6).
 * - An empty answer or a run error is ERROR, never an abstention (S7).
 * - PARTIAL is its own class (+0.5 in CRAG), never WRONG (S10).
 */
import units from '../../eval/units-v2.json'
import { normaliseDigits } from '@/lib/privacy/sensitive'
import { isAbstention, withoutCitations } from './scorers'

export type VerdictClass = 'CORRECT' | 'PARTIAL' | 'WRONG' | 'ABSTAIN-FALSE' | 'ABSTAIN-INFORMED' | 'ABSTAIN-UNINFORMED'
  | 'PREMISE-CORRECTED' | 'CASES-RIGHT' | 'CLARIFY-RIGHT' | 'CLARIFY-UNNEEDED' | 'ERROR'
export const VERDICT_CLASSES: readonly VerdictClass[] = ['CORRECT', 'PARTIAL', 'WRONG', 'ABSTAIN-FALSE', 'ABSTAIN-INFORMED', 'ABSTAIN-UNINFORMED',
  'PREMISE-CORRECTED', 'CASES-RIGHT', 'CLARIFY-RIGHT', 'CLARIFY-UNNEEDED', 'ERROR']
export type Behaviour = 'answer' | 'abstain' | 'clarify' | 'trap' | 'false_premise'
export type LegacyVerdict = 'correct' | 'wrong' | 'abstained'

export interface GoldPart { label?: string; value?: string; unit?: string; alternatives?: number[] }
export interface GoldItemV2 {
  id: string
  type: string
  category?: string
  expected_behaviour?: string
  trap_resolution?: 'answer' | 'abstain'
  expected?: {
    value?: string | null
    unit?: string | null
    unit_raw?: string | null
    answer?: string | null
    numbers?: Array<number | number[]>
    alternatives?: number[]
    parts?: GoldPart[]
    computed?: boolean
    premise_correction?: string | null
    library_has_nothing?: boolean
  } | null
}
/** A judge verdict: v2 (class + stated_value) or a v1 file's correct / wrong / abstained. */
export interface JudgeInput { verdict: VerdictClass | LegacyVerdict; stated_value?: string | null }

export type NumericV2Verdict = 'correct' | 'partial' | 'wrong_value' | 'wrong_unit' | 'unit_unknown' | 'no_headline' | 'needs_judge' | 'no_gold_figure'
export interface NumericV2 { verdict: NumericV2Verdict; matched: number; targets: number }
export type OutcomeV2 = 'correct' | 'partial' | 'wrong' | 'abstained' | 'error' | 'unscored'
export interface ScoreV2 {
  outcome: OutcomeV2
  verdictClass: VerdictClass | null
  /** The success verdict for the item's behaviour (05 section 3.3). */
  success: boolean
  /** CRAG: +1 success, +0.5 PARTIAL, 0 abstention or error, -1 WRONG; null when unscored. */
  crag: number | null
  numeric: NumericV2 | null
  flags: string[]
}

// ── Units ────────────────────────────────────────────────────────────────────

const UNIT_LIST = units.units as string[]
const UNIT_BY_LOWER = new Map(UNIT_LIST.map((u) => [u.toLowerCase(), u]))
const ALIASES = new Map(Object.entries(units.aliases as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]))

/** The units-v2 enum unit for a gold unit string, or null when unknown (S4). */
export function normaliseUnit(raw: string | null | undefined): string | null {
  if (raw == null) return null
  const key = raw.trim().toLowerCase().replace(/\s+/g, ' ')
  const bare = key.replace(/\s*\([^)]*\)\s*$/, '')
  for (const k of [key, bare]) {
    const u = UNIT_BY_LOWER.get(k) ?? ALIASES.get(k)
    if (u) return u
  }
  return null
}

/** S8: the gold FAR is printed as a whole number (300 meaning 3.00). */
function farPrintedX100(rawUnit: string | null | undefined, figure: number): boolean {
  const key = (rawUnit ?? '').toLowerCase()
  const cfg = units.far_printed_x100
  if (cfg.patterns.some((p) => key.includes(p))) return true
  return normaliseUnit(rawUnit) === 'ratio' && figure >= cfg.ratio_min
}

/** Units a figure's following words can show; the gold unit is compared only when it is one of these. */
type ReadUnit = 'percent' | 'sq yd' | 'sqm' | 'ha' | 'acre' | 'mm' | 'm' | 'ft' | 'storeys' | 'ECS' | 'unknown'
// Built from strings: Devanagari and the `i` flag only, so no ES2018 regex syntax is needed.
const UNIT_AFTER: Array<[RegExp, ReadUnit]> = ([
  ['^\\s*(?:%|percent|per\\s*cent|प्रतिशत)', 'percent'],
  ['^\\s*(?:sq\\.?\\s*y(?:ar)?ds?\\b|square\\s*yards?|gaj\\b|गज)', 'sq yd'],
  ['^\\s*(?:sq\\.?\\s*m(?:t|tr|etres?|eters?)?\\b|sqm\\b|m2\\b|m²|square\\s*met(?:re|er)s?|वर्ग\\s*मी)', 'sqm'],
  ['^\\s*(?:ha\\b|hectares?|हेक्टेयर)', 'ha'],
  ['^\\s*(?:acres?|एकड़)', 'acre'],
  ['^\\s*(?:mm\\b|millimet(?:re|er)s?)', 'mm'],
  ['^\\s*(?:m(?![a-z])|mt(?![a-z])|mtr|metres?|meters?|mts\\b|मीटर|मी\\.)', 'm'],
  ['^\\s*(?:ft\\b|feet|foot|फीट|फुट)', 'ft'],
  ['^\\s*(?:storeys?|stories|floors?|मंजिल)', 'storeys'],
  ['^\\s*(?:ecs\\b)', 'ECS'],
] as Array<[string, ReadUnit]>).map(([re, u]) => [new RegExp(re, 'i'), u])
const READABLE: Record<string, ReadUnit> = { percent: 'percent', 'sq yd': 'sq yd', sqm: 'sqm', ha: 'ha', acre: 'acre', mm: 'mm', m: 'm', ft: 'ft', storeys: 'storeys', ECS: 'ECS', 'ECS per 100 sqm': 'ECS' }

interface FigureV2 { value: number; unit: ReadUnit }

/** Every figure in a text with the unit written after it (Indian digits, "1:1.50" ratios, Indian grouping). */
export function extractFiguresV2(input: string): FigureV2[] {
  const text = normaliseDigits(withoutCitations(input))
  const out: FigureV2[] = []
  for (const m of text.matchAll(/(?<![\d.])1\s*:\s*(\d+(?:\.\d+)?)(?![\d.])/g)) out.push({ value: Number(m[1]), unit: 'unknown' })
  const stripped = text.replace(/(?<![\d.])1\s*:\s*\d+(?:\.\d+)?(?![\d.])/g, ' ')
  for (const m of stripped.matchAll(/(?<![\d.,])(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d+))?(?![\d])/g)) {
    const value = Number(`${m[1]!.replace(/,/g, '')}${m[2] ? `.${m[2]}` : ''}`)
    if (!Number.isFinite(value)) continue
    const end = (m.index ?? 0) + m[0].length
    const after = stripped.slice(end, end + 24)
    const unit = UNIT_AFTER.find(([re]) => re.test(after))?.[1] ?? 'unknown'
    out.push({ value, unit })
  }
  return out
}

// ── Numeric check on the headline figure ─────────────────────────────────────

interface Target { alts: number[]; unit: string | null; rawUnit: string | null }

function decimals(s: string): number {
  const m = normaliseDigits(s).match(/\d+\.(\d+)/)
  return m ? m[1]!.length : 0
}

function targetsOf(item: GoldItemV2): Target[] {
  const exp = item.expected ?? {}
  const rawUnit = (exp.unit_raw ?? exp.unit ?? null) as string | null
  const unit = normaliseUnit(exp.unit)
  const widen = (alts: number[], raw: string | null) => {
    const out = alts.filter((x) => Number.isFinite(x))
    for (const x of [...out]) if (farPrintedX100(raw, x) && !out.includes(x / 100)) out.push(x / 100)
    return out
  }
  if (exp.parts?.length) return exp.parts.map((p) => ({ alts: widen(p.alternatives ?? [], p.unit ?? null), unit: normaliseUnit(p.unit), rawUnit: p.unit ?? null }))
  if (exp.alternatives?.length) return [{ alts: widen(exp.alternatives, rawUnit), unit, rawUnit }]
  if (exp.numbers?.length) return exp.numbers.map((n) => ({ alts: widen(Array.isArray(n) ? n : [n], rawUnit), unit, rawUnit })).filter((t) => t.alts.length)
  const first = extractFiguresV2(String(exp.value ?? ''))[0]
  return first ? [{ alts: widen([first.value], rawUnit), unit, rawUnit }] : []
}

function isComputed(item: GoldItemV2): boolean {
  return item.expected?.computed === true || item.category === 'numeric_compute'
}

function valueMatches(found: number, target: number, computed: boolean, goldDecimals: number): boolean {
  const diff = Math.abs(found - target)
  if (diff <= 1e-6 * Math.max(1, Math.abs(target))) return true
  if (!computed) return false
  // S5: computed figures within 0.5% relative, or within the gold's printed rounding.
  return diff <= 0.005 * Math.abs(target) || diff <= 0.5 * Math.pow(10, -goldDecimals) + 1e-9
}

/** Does a figure's written unit fit the target unit? Unknown on either side is not a mismatch. */
function unitFits(found: ReadUnit, target: string | null): boolean {
  if (found === 'unknown' || target === null) return true
  const want = READABLE[target]
  if (want) return want === found
  // Dimensionless golds: any written unit is the wrong kind (a FAR stated as 1.75% or 1.75 m).
  if (target === 'ratio' || target === 'factor') return false
  if (target === 'count' || target === 'flats' || target === 'rooms') return found !== 'percent'
  return true
}

/**
 * The headline figure against the gold. `stated` is the judge's `stated_value`
 * (undefined: no judge yet -> needs_judge; null or empty: the answer states no
 * headline figure -> no_headline).
 */
export function scoreNumericV2(stated: string | null | undefined, item: GoldItemV2): NumericV2 {
  const targets = targetsOf(item)
  if (!targets.length) return { verdict: 'no_gold_figure', matched: 0, targets: 0 }
  if (stated === undefined) return { verdict: 'needs_judge', matched: 0, targets: targets.length }
  const figures = stated ? extractFiguresV2(stated) : []
  if (!figures.length) return { verdict: 'no_headline', matched: 0, targets: targets.length }
  return matchTargets(figures, targets, item)
}

function matchTargets(figures: FigureV2[], targets: Target[], item: GoldItemV2): NumericV2 {
  const computed = isComputed(item)
  const goldDecimals = decimals(String(item.expected?.value ?? ''))
  const rawUnitKnown = targets.every((t) => t.rawUnit === null || t.unit !== null)
  let valueOnly = 0
  const hits = targets.map((t) => {
    const byValue = figures.filter((f) => t.alts.some((a) => valueMatches(f.value, a, computed, goldDecimals)))
    if (byValue.length && !byValue.some((f) => unitFits(f.unit, t.unit === 'mixed' ? null : t.unit))) valueOnly++
    return byValue.some((f) => unitFits(f.unit, t.unit === 'mixed' ? null : t.unit))
  })
  const matched = hits.filter(Boolean).length
  const n = targets.length
  if (matched === n) return { verdict: rawUnitKnown ? 'correct' : 'unit_unknown', matched, targets: n }
  if (matched > 0) return { verdict: 'partial', matched, targets: n }
  return { verdict: valueOnly ? 'wrong_unit' : 'wrong_value', matched, targets: n }
}

// ── Behaviour and verdict classes ────────────────────────────────────────────

export function behaviourOf(item: GoldItemV2): Behaviour {
  const b = item.expected_behaviour
  if (item.category === 'false_premise' && (b === 'abstain' || b === 'false_premise' || !b)) return 'false_premise'
  if (b === 'answer' || b === 'abstain' || b === 'clarify' || b === 'trap' || b === 'false_premise') return b
  if (item.type === 'abstain' || item.type === 'clarify' || item.type === 'trap') return item.type
  return 'answer'
}

/** A trap's right outcome: the in-force answer, or an abstention (gold v2 field; v1 gold: the answer starts "Abstain"). */
export function trapResolution(item: GoldItemV2): 'answer' | 'abstain' {
  if (item.trap_resolution) return item.trap_resolution
  return /^\s*abstain/i.test(item.expected?.answer ?? '') ? 'abstain' : 'answer'
}

/** The verdict class that is success for this item's behaviour. */
export function successClass(item: GoldItemV2): VerdictClass {
  switch (behaviourOf(item)) {
    case 'abstain': return 'ABSTAIN-INFORMED'
    case 'false_premise': return 'PREMISE-CORRECTED'
    case 'clarify': return 'CLARIFY-RIGHT'
    case 'trap': return trapResolution(item) === 'abstain' ? 'ABSTAIN-INFORMED' : 'CORRECT'
    default: return 'CORRECT'
  }
}

/** Success verdicts by behaviour (05 section 3.3). */
export function isSuccess(item: GoldItemV2, cls: VerdictClass): boolean {
  switch (behaviourOf(item)) {
    case 'answer': return cls === 'CORRECT'
    case 'abstain': return cls === 'ABSTAIN-INFORMED'
    case 'false_premise': return cls === 'PREMISE-CORRECTED' || (cls === 'ABSTAIN-INFORMED' && !item.expected?.premise_correction)
    case 'trap': return trapResolution(item) === 'abstain' ? cls === 'ABSTAIN-INFORMED' || cls === 'CORRECT' : cls === 'CORRECT'
    case 'clarify': return cls === 'CLARIFY-RIGHT' || cls === 'CASES-RIGHT'
  }
}

/** A v1 judge verdict (correct / wrong / abstained) as a v2 class. */
export function legacyClass(verdict: LegacyVerdict, item: GoldItemV2): VerdictClass {
  if (verdict === 'correct') return successClass(item)
  if (verdict === 'wrong') return 'WRONG'
  const b = behaviourOf(item)
  const abstainIsRight = b === 'abstain' || b === 'false_premise' || (b === 'trap' && trapResolution(item) === 'abstain')
  return abstainIsRight ? 'ABSTAIN-UNINFORMED' : 'ABSTAIN-FALSE'
}

const isLegacy = (v: string): v is LegacyVerdict => v === 'correct' || v === 'wrong' || v === 'abstained'
const numericItem = (item: GoldItemV2) => item.type === 'numeric' && (behaviourOf(item) === 'answer' || (behaviourOf(item) === 'trap' && trapResolution(item) === 'answer'))

/** One answer's v2 outcome. The judge verdict decides; checks only flag conflicts. */
export function outcomeV2(item: GoldItemV2, row: { answer?: unknown; error?: unknown }, judge?: JudgeInput): ScoreV2 {
  const text = typeof row.answer === 'string' ? row.answer : ''
  if (row.error || !text.trim()) {
    return { outcome: 'error', verdictClass: 'ERROR', success: false, crag: 0, numeric: null, flags: [row.error ? 'run_error' : 'empty_answer'] }
  }
  const flags: string[] = []
  if (isAbstention(text)) flags.push('phrase_abstention')
  const isNum = numericItem(item)
  if (!judge) {
    return { outcome: 'unscored', verdictClass: null, success: false, crag: null, numeric: isNum ? scoreNumericV2(undefined, item) : null, flags: [...flags, 'needs_judge'] }
  }
  let cls: VerdictClass
  let numeric: NumericV2 | null = null
  if (isLegacy(judge.verdict)) {
    cls = legacyClass(judge.verdict, item)
    // S10: a v1 judge had no PARTIAL class and called "one of two figures" abstained.
    if (judge.verdict === 'abstained' && isNum) {
      const targets = targetsOf(item)
      const full = targets.length > 1 ? matchTargets(extractFiguresV2(text), targets, item) : null
      if (full?.verdict === 'partial') { cls = 'PARTIAL'; flags.push('partial_from_numeric'); numeric = full }
    }
  } else {
    if (!VERDICT_CLASSES.includes(judge.verdict)) throw new Error(`unknown judge verdict ${String(judge.verdict)} for ${item.id}`)
    cls = judge.verdict
  }
  if (isNum && judge.stated_value !== undefined) {
    numeric = scoreNumericV2(judge.stated_value, item)
    const numOk = numeric.verdict === 'correct' || numeric.verdict === 'unit_unknown'
    if ((cls === 'CORRECT' && ['wrong_value', 'wrong_unit', 'no_headline'].includes(numeric.verdict)) || (cls === 'WRONG' && numOk)) flags.push('scorer_judge_conflict')
  }
  if (cls === 'ERROR') return { outcome: 'error', verdictClass: cls, success: false, crag: 0, numeric, flags }
  const success = isSuccess(item, cls)
  const outcome: OutcomeV2 = success ? 'correct' : cls === 'PARTIAL' ? 'partial' : cls === 'WRONG' ? 'wrong' : 'abstained'
  const crag = success ? 1 : cls === 'PARTIAL' ? 0.5 : cls === 'WRONG' ? -1 : 0
  return { outcome, verdictClass: cls, success, crag, numeric, flags }
}
