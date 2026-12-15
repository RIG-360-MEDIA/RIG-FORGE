/**
 * Hindi normalise and render check (plan S5.10, K13/K22; RC-H1, gap B8).
 *
 * Experiment E4 has not run, so only the zero-risk arm is implemented:
 * Devanagari digit and unit normalisation for parsing and verification, and
 * the render check that every figure and unit of an English draft survives
 * in its Hindi render (failure: the English draft is shown with a note). The
 * English-twin and Hindi-instruction arms (DR-E4c, DR-E4d) wait for E4.
 */
import { normaliseNumbers } from './units'

/** Hindi unit words to one canonical form, longest first. */
const UNIT_WORDS: Array<[RegExp, string]> = [
  [/वर्ग\s*मीटर|वर्गमीटर|वर्ग\s*मी\.?|व\.?\s?मी\.?|व०मी०/gu, 'sq m'],
  [/वर्ग\s*फ(?:ुट|ीट)|वर्गफुट/gu, 'sq ft'],
  [/वर्ग\s*गज|वर्गगज/gu, 'sq yd'],
  [/हेक्टेयर|हेक्टर/gu, 'hectare'],
  [/एकड़|एकड/gu, 'acre'],
  [/प्रतिशत/gu, '%'],
  [/मीटर|मी\./gu, 'm'],
  [/फ(?:ुट|ीट)/gu, 'ft'],
]

/** Digits in ASCII, Indian grouping removed, Hindi unit words canonical. */
export function normaliseHindi(text: string): string {
  let t = normaliseNumbers(text)
  for (const [re, to] of UNIT_WORDS) t = t.replace(re, to)
  return t
}

const UNIT_AFTER = /^\s*(sq\.?\s?m|sq\.?\s?ft|sq\.?\s?yd|sqm|sqft|hectare|acre|%|m|ft|ecs)(?![\p{L}])/iu

export interface FigureWithUnit { value: number; unit: string }

/** Every figure in the text with the unit right after it ('' when none). Citation marks skipped. */
export function figuresWithUnits(text: string): FigureWithUnit[] {
  const t = normaliseHindi(text).replace(/\[\d{1,2}\]/g, ' ')
  const out: FigureWithUnit[] = []
  for (const m of t.matchAll(/(?<![\d.])\d+(?:\.\d+)?(?![\d])/g)) {
    const after = t.slice((m.index ?? 0) + m[0].length)
    const u = UNIT_AFTER.exec(after)
    out.push({ value: Number(m[0]), unit: u ? u[1]!.toLowerCase().replace(/\.|\s/g, '').replace(/^sqm$/, 'sqm') : '' })
  }
  return out
}

const key = (f: FigureWithUnit) => `${f.value}|${f.unit}`

/** Every figure and unit of the English draft appears in the Hindi render (as a multiset). */
export function renderPreserves(english: string, hindi: string): { ok: boolean; missing: string[] } {
  const have = new Map<string, number>()
  for (const f of figuresWithUnits(hindi)) have.set(key(f), (have.get(key(f)) ?? 0) + 1)
  const missing: string[] = []
  for (const f of figuresWithUnits(english)) {
    const n = have.get(key(f)) ?? 0
    if (n > 0) have.set(key(f), n - 1)
    else missing.push(`${f.value}${f.unit ? ` ${f.unit}` : ''}`)
  }
  return { ok: missing.length === 0, missing }
}

export const RENDER_FALLBACK_NOTE = '_हिंदी अनुवाद में सभी आँकड़े सुरक्षित नहीं रहे, इसलिए अंग्रेज़ी उत्तर दिखाया जा रहा है। (The Hindi render did not keep every figure, so the English answer is shown.)_'

/** The Hindi render when it keeps every figure; else the English draft with a note. */
export function chooseHindiRender(english: string, hindi: string | null): { text: string; usedFallback: boolean; missing: string[] } {
  if (!hindi || !hindi.trim()) return { text: `${english}\n\n${RENDER_FALLBACK_NOTE}`, usedFallback: true, missing: [] }
  const check = renderPreserves(english, hindi)
  if (check.ok) return { text: hindi, usedFallback: false, missing: [] }
  return { text: `${english}\n\n${RENDER_FALLBACK_NOTE}`, usedFallback: true, missing: check.missing }
}
