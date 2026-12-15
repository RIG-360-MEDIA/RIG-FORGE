/**
 * Scorers for the gold set (gaps G1, G5; plan S1.2). Pure functions, so they
 * are unit-tested on hand cases and the same code scores every run.
 *
 * Numeric checker: reads every figure in an answer (any Indian digits,
 * "1:1.50" ratios, percentages, metres) and compares with the gold value and
 * unit. "fatal" = the answer states a figure of the gold's kind that is not
 * the gold value, or the right number in the wrong unit (percent vs ratio).
 */
import { normaliseDigits } from '@/lib/privacy/sensitive'

export type GoldUnit = 'ratio' | 'm' | 'ft' | 'percent' | 'sqm' | 'count' | 'storeys' | 'none'

export interface Figure {
  value: number
  unit: GoldUnit | 'unknown'
  raw: string
}

const UNIT_AFTER: Array<[RegExp, GoldUnit]> = [
  [/^\s*(?:%|percent|per\s*cent|प्रतिशत)/i, 'percent'],
  [/^\s*(?:sq\.?\s*m(?:t|tr|etres?|eters?)?|sqm|m2|m²|वर्ग\s*मी)/i, 'sqm'],
  [/^\s*(?:m(?![a-z])|mt(?![a-z])|mtr|metres?|meters?|मीटर|मी\.)/i, 'm'],
  [/^\s*(?:ft|feet|foot|फीट|फुट)/i, 'ft'],
  [/^\s*(?:storeys?|stories|floors?|मंजिल)/i, 'storeys'],
]

/** Every figure in a text with the unit written right after it. */
export function extractFigures(input: string): Figure[] {
  const text = normaliseDigits(input)
  const out: Figure[] = []
  // "1:1.50" (FAR written as a ratio) counts as 1.5.
  for (const m of text.matchAll(/(?<![\d.])1\s*:\s*(\d+(?:\.\d+)?)(?![\d.])/g)) {
    out.push({ value: Number(m[1]), unit: 'ratio', raw: m[0] })
  }
  const stripped = text.replace(/(?<![\d.])1\s*:\s*\d+(?:\.\d+)?(?![\d.])/g, ' ')
  for (const m of stripped.matchAll(/(?<![\d.,])(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d+))?(?![\d])/g)) {
    const value = Number(`${m[1]!.replace(/,/g, '')}${m[2] ? `.${m[2]}` : ''}`)
    if (!Number.isFinite(value)) continue
    const after = stripped.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 14)
    let unit: Figure['unit'] = 'unknown'
    for (const [re, u] of UNIT_AFTER) if (re.test(after)) { unit = u; break }
    out.push({ value, unit, raw: m[0] })
  }
  return out
}

const sameNumber = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b))

function unitFits(found: Figure['unit'], gold: GoldUnit): boolean {
  if (found === gold) return true
  // A FAR is usually written bare ("FAR 1.75") or as a ratio.
  if (gold === 'ratio') return found === 'unknown'
  if (gold === 'count' || gold === 'none') return found === 'unknown'
  return false
}

/** partial: some, not all, of several required gold figures. */
export type NumericVerdict = 'correct' | 'partial' | 'fatal_wrong_value' | 'fatal_wrong_unit' | 'missing'

/** The first figure of a gold value, or null when it has none. */
export function goldFigure(value: string): number | null {
  const first = extractFigures(value)[0]
  return first ? first.value : null
}

/** Citation markers ("[2]", "[1, 3]", "[n][m]") are not figures (red team 9 Dec: "1.75 [2]" scored as 2). */
export function withoutCitations(text: string): string {
  return text.replace(/\[\s*\d+(?:\s*[,–-]\s*\d+)*\s*\]/g, ' ')
}

/** A required gold figure, or alternatives any one of which counts (a FAR printed "225" meaning 2.25). */
export type GoldNumber = number | number[]

export function scoreNumeric(answer: string, gold: { value: string; unit: GoldUnit; numbers?: GoldNumber[] }): { verdict: NumericVerdict; figures: Figure[] } {
  // Explicit gold figures win (red team 9 Dec: "Clause 4.2: 6 m" was read as
  // 4.2, and "4.5 / 3 / 1.5 / 1.5" checked only 4.5): every one must be stated.
  const targets: number[][] = gold.numbers?.length
    ? gold.numbers.map((n) => (Array.isArray(n) ? n : [n]).filter((x) => Number.isFinite(x))).filter((alts) => alts.length > 0)
    : [goldFigure(gold.value)].filter((n): n is number => n !== null).map((n) => [n])
  const figures = extractFigures(withoutCitations(answer))
  if (!targets.length) return { verdict: 'missing', figures }
  // Several gold figures often mix units (FAR and coverage %): one gold unit
  // cannot fit them all, so each is matched by value (independent review 9 Dec).
  const unitOk = (f: Figure) => targets.length > 1 || unitFits(f.unit, gold.unit)
  const fits = targets.map((alts) => alts.some((t) => figures.some((f) => sameNumber(f.value, t) && unitOk(f))))
  if (fits.every(Boolean)) return { verdict: 'correct', figures }
  if (fits.some(Boolean)) return { verdict: 'partial', figures }
  const target = targets[0]![0]!
  if (figures.some((f) => sameNumber(f.value, target))) return { verdict: 'fatal_wrong_unit', figures }
  // A figure of the same kind that is not the gold value.
  const sameKind = figures.filter((f) => unitFits(f.unit, gold.unit) && !(gold.unit === 'ratio' && f.value > 20))
  if (sameKind.length) return { verdict: 'fatal_wrong_value', figures }
  return { verdict: 'missing', figures }
}

/** Did the answer abstain ("not found", "not in the documents", Hindi too)? */
export function isAbstention(answer: string): boolean {
  return /could not find this|not (?:found|given|stated|covered) in (?:the )?(?:documents|bylaws)|search is unavailable|do not answer bylaw questions from general knowledge|मुझे यह .* में नहीं मिला|उपलब्ध नहीं/i.test(answer)
}

/** Does the answer ask the user for missing information? */
export function isClarification(answer: string): boolean {
  return /\?\s*$|which (?:state|city|authority)|please (?:tell|share|give) (?:me )?(?:the )?(?:plot|state|city|use)|कौन सा|कृपया .* बताएं/im.test(answer.trim())
}

// ── Retrieval metrics ────────────────────────────────────────────────────────

/** Rank (1-based) of the first retrieved document matching the gold file, or null. */
export function firstHitRank(retrievedFileNames: string[], goldFile: string): number | null {
  const want = goldFile.trim().toLowerCase()
  const i = retrievedFileNames.findIndex((f) => f.trim().toLowerCase() === want)
  return i < 0 ? null : i + 1
}

export function recallAtK(ranks: Array<number | null>, k: number): number {
  if (!ranks.length) return 0
  return ranks.filter((r) => r !== null && r <= k).length / ranks.length
}

export function meanReciprocalRank(ranks: Array<number | null>): number {
  if (!ranks.length) return 0
  return ranks.reduce<number>((s, r) => s + (r ? 1 / r : 0), 0) / ranks.length
}

// ── Statistics ───────────────────────────────────────────────────────────────

/** Wilson score interval (95%) for a proportion. */
export function wilson(successes: number, n: number, z = 1.96): { p: number; low: number; high: number } {
  if (n === 0) return { p: 0, low: 0, high: 0 }
  const p = successes / n
  const d = 1 + (z * z) / n
  const centre = (p + (z * z) / (2 * n)) / d
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d
  return { p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) }
}
