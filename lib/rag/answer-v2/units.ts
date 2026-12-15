/**
 * Unit normaliser (plan ST5.08.01, K13, gap B8), on top of the area parser
 * in lib/rules/units.ts.
 *
 * - numbers in any Indian script and with Indian grouping ("1,50,000");
 * - area units with one legal definition convert exactly (sq m, sq ft,
 *   sq yd / gaj, acre, hectare, sq km);
 * - regional units (bigha, biswa, marla, kanal, ...) convert ONLY with a
 *   factor for that state that cites its source document; otherwise the
 *   result is the flag "region factor unknown", never a number (HARD);
 * - lengths in metres and feet;
 * - FAR printed x100 ("300" for 3.0, scorer case S8) is read as a ratio only
 *   when the column header says it is printed that way.
 */
import { normaliseDigits } from '@/lib/privacy/sensitive'
import { parseAreas, type AreaUnit } from '@/lib/rules/units'

export const EXACT_SQM: Partial<Record<AreaUnit, number>> = {
  sqm: 1,
  sqft: 0.09290304,
  sqyd: 0.83612736,
  acre: 4046.8564224,
  hectare: 10_000,
  sqkm: 1_000_000,
}

/** A regional unit's size in one state, with the document that prints it. */
export interface RegionFactor {
  unit: AreaUnit
  state: string
  sqm: number
  source: { document: string; page?: number }
}

/**
 * Verified regional factors. Empty until each factor is read from a source
 * document (evidence S5.08 region-factors.md); until then every regional
 * unit returns the flag.
 */
export const REGION_FACTORS: readonly RegionFactor[] = []

export type Converted =
  | { ok: true; value: number; unit: AreaUnit; source?: RegionFactor['source'] }
  | { ok: false; flag: 'region factor unknown'; unit: AreaUnit }

/** "1,50,000" / "१,५०,०००" / "12,345.6" / "2.5" as a number; null if it is not one. */
export function parseIndianNumber(s: string): number | null {
  const t = normaliseDigits(s.normalize('NFC')).trim()
  if (!/^\d{1,3}(?:,\d{2,3})*(?:\.\d+)?$|^\d+(?:\.\d+)?$/.test(t)) return null
  const n = Number(t.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

/** Text with every digit in ASCII and Indian grouping commas removed inside numbers. */
export function normaliseNumbers(text: string): string {
  return normaliseDigits(text.normalize('NFC')).replace(/\d{1,3}(?:,\d{2,3})+(?:\.\d+)?/g, (m) => m.replace(/,/g, ''))
}

function sqmOf(unit: AreaUnit, state: string | undefined, factors: readonly RegionFactor[]): { sqm: number; source?: RegionFactor['source'] } | null {
  const exact = EXACT_SQM[unit]
  if (exact !== undefined) return { sqm: exact }
  if (!state) return null
  const f = factors.find((x) => x.unit === unit && x.state.toLowerCase() === state.toLowerCase() && x.source?.document)
  return f ? { sqm: f.sqm, source: f.source } : null
}

/** Convert an area; a regional unit needs a cited factor for the state. */
export function convertArea(value: number, from: AreaUnit, to: AreaUnit, opts: { state?: string; factors?: readonly RegionFactor[] } = {}): Converted {
  const factors = opts.factors ?? REGION_FACTORS
  const a = sqmOf(from, opts.state, factors)
  if (!a) return { ok: false, flag: 'region factor unknown', unit: from }
  const b = sqmOf(to, opts.state, factors)
  if (!b) return { ok: false, flag: 'region factor unknown', unit: to }
  const v = (value * a.sqm) / b.sqm
  return { ok: true, value: Math.round(v * 1000) / 1000, unit: to, ...(a.source ?? b.source ? { source: a.source ?? b.source } : {}) }
}

/** The first area in the text, in sq m (or the flag). Null when the text gives no area. */
export function areaToSqm(text: string, opts: { state?: string; factors?: readonly RegionFactor[] } = {}): Converted | null {
  const a = parseAreas(normaliseNumbers(text))[0]
  if (!a) return null
  return convertArea(a.value, a.unit, 'sqm', opts)
}

export type LengthUnit = 'm' | 'ft'
const FT = 0.3048

const LENGTH = /(?<![\p{L}\d.])(\d+(?:\.\d+)?)\s*(metres?|meters?|mtrs?|mt|m|मीटर|मी\.?|feet|foot|ft\.?|फुट|फीट)(?![\p{L}\p{M}²2])/iu

/** The first length in the text ("12 m", "40 ft", "१२ मीटर"). */
export function parseLength(text: string): { value: number; unit: LengthUnit; metres: number } | null {
  const m = LENGTH.exec(normaliseNumbers(text))
  if (!m) return null
  const value = Number(m[1])
  const unit: LengthUnit = /^(?:f|फ)/iu.test(m[2]!) ? 'ft' : 'm'
  return { value, unit, metres: Math.round((unit === 'ft' ? value * FT : value) * 1000) / 1000 }
}

export function convertLength(value: number, from: LengthUnit, to: LengthUnit): number {
  const m = from === 'ft' ? value * FT : value
  return Math.round((to === 'ft' ? m / FT : m) * 1000) / 1000
}

/** A FAR column whose header says the figures are printed x100 or as a percentage. */
const FAR_X100 = /(?:f\.?\s?a\.?\s?r\.?|floor area ratio|fsi|एफ\.?\s?ए\.?\s?आर)[^|\n]{0,30}(?:x\s?100|×\s?100|\*\s?100|in\s*%|\(\s*%\s*\)|percent|प्रतिशत)|(?:x\s?100|×\s?100)[^|\n]{0,20}(?:f\.?\s?a\.?\s?r|fsi)/iu

/** A printed FAR as a ratio: "300" under "FAR (x100)" is 3.0; otherwise unchanged. */
export function farFromPrinted(printed: number, header: string): { far: number; scaled: boolean } {
  if (FAR_X100.test(header.normalize('NFC'))) return { far: Math.round((printed / 100) * 10000) / 10000, scaled: true }
  return { far: printed, scaled: false }
}
