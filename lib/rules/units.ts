/**
 * Area expressions in Indian questions and documents (gap B8).
 *
 * Understands numbers in any Indian script, fractions spoken in Hindi
 * ("dedh", "dhai", "sadhe teen", "paune", "sava"; डेढ़, ढाई, साढ़े, पौने, सवा),
 * number words up to ten, and area units in English, Hindi and romanised
 * Hindi ("200 वर्ग गज", "200 varg meter", "200 gaj", "2 bigha").
 *
 * Converts to square metres ONLY units with one legal definition (sq m, sq ft,
 * sq yd / gaj, acre, hectare, sq km). Regional units (bigha, biswa, marla,
 * kanal, guntha, cent, ground, katha, decimal) differ by state and even
 * district, so they come back with sqm null and needsRegion true: the caller
 * asks which region, or uses a verified regional table (plan S1.6). Never a
 * silent guess.
 */
import { normaliseDigits } from '@/lib/privacy/sensitive'

export type AreaUnit =
  | 'sqm' | 'sqft' | 'sqyd' | 'acre' | 'hectare' | 'sqkm'
  | 'bigha' | 'biswa' | 'marla' | 'kanal' | 'guntha' | 'cent' | 'ground' | 'katha' | 'decimal'

export interface ParsedArea {
  value: number
  unit: AreaUnit
  /** Square metres, or null when the unit depends on the region. */
  sqm: number | null
  needsRegion: boolean
  /** The text that was read. */
  raw: string
}

// Exact legal conversions to square metres.
const EXACT_SQM: Partial<Record<AreaUnit, number>> = {
  sqm: 1,
  sqft: 0.09290304,
  sqyd: 0.83612736,
  acre: 4046.8564224,
  hectare: 10_000,
  sqkm: 1_000_000,
}

// Longest forms first inside each group; matched case-insensitively.
const UNIT_FORMS: Array<[AreaUnit, string[]]> = [
  ['sqm', ['square metres', 'square meters', 'square metre', 'square meter', 'sq. metres', 'sq. meters', 'sq.metres', 'sq.meters', 'sq metres', 'sq meters', 'sq. metre', 'sq metre', 'sq meter', 'sq. mtr', 'sq mtrs', 'sq mtr', 'sq. mt', 'sq.mt', 'sqmtr', 'sq mt', 'sqmt', 'sq. m', 'sq.m', 'sq m', 'sqm', 'm2', 'm²', 'varg metre', 'varg meter', 'varg mtr', 'varg mt', 'varg m', 'वर्गमीटर', 'वर्ग मीटर', 'वर्ग मी.', 'वर्ग मी', 'व.मी.', 'व०मी०', 'वर्ग मि.']],
  ['sqft', ['square feet', 'square foot', 'sq. feet', 'sq feet', 'sq. ft.', 'sq. ft', 'sq.ft', 'sq ft', 'sqft', 'ft2', 'ft²', 'varg feet', 'varg fut', 'varg foot', 'वर्ग फुट', 'वर्ग फीट', 'वर्गफुट']],
  ['sqyd', ['square yards', 'square yard', 'sq. yards', 'sq yards', 'sq. yd', 'sq.yd', 'sq yd', 'sqyd', 'varg gaj', 'varg gaz', 'gaj', 'gaz', 'वर्ग गज', 'वर्गगज', 'गज']],
  ['hectare', ['hectares', 'hectare', 'ha', 'हेक्टेयर', 'हेक्टर']],
  ['acre', ['acres', 'acre', 'एकड़', 'एकड']],
  ['sqkm', ['square kilometres', 'square kilometers', 'sq km', 'sqkm', 'km2', 'km²', 'वर्ग किलोमीटर']],
  ['bigha', ['bighas', 'bigha', 'beegha', 'बीघा', 'बिघा']],
  ['biswa', ['biswas', 'biswa', 'बिस्वा']],
  ['kanal', ['kanals', 'kanal', 'कनाल']],
  ['marla', ['marlas', 'marla', 'मरला']],
  ['guntha', ['gunthas', 'guntha', 'gunta', 'गुंठा']],
  ['cent', ['cents', 'cent']],
  ['ground', ['grounds', 'ground']],
  ['katha', ['kathas', 'katha', 'kattha', 'कट्ठा', 'कठा']],
  ['decimal', ['decimals', 'decimal', 'dismil', 'डिसमिल']],
]

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhah: 6, chhe: 6, cheh: 6, saat: 7, aath: 8, nau: 9, das: 10,
  'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'छः': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10,
  half: 0.5, aadha: 0.5, 'आधा': 0.5,
  dedh: 1.5, derh: 1.5, 'डेढ़': 1.5, 'डेढ': 1.5,
  dhai: 2.5, dhaai: 2.5, 'ढाई': 2.5,
}
// "sadhe teen" = 3.5, "paune do" = 1.75, "sava do" = 2.25.
const MODIFIERS: Record<string, number> = {
  sadhe: 0.5, saadhe: 0.5, 'साढ़े': 0.5, 'साढे': 0.5,
  sava: 0.25, savaa: 0.25, sawa: 0.25, 'सवा': 0.25,
  paune: -0.25, pone: -0.25, 'पौने': -0.25,
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const NOT_LETTER_BEFORE = String.raw`(?<![\p{L}\p{M}])`
const NOT_LETTER_AFTER = String.raw`(?![\p{L}\p{M}])`

const ALL_FORMS = UNIT_FORMS
  .flatMap(([unit, forms]) => forms.map((f) => ({ unit, f })))
  .sort((a, b) => b.f.length - a.f.length)
const UNIT_RE = new RegExp(`^\\s*(?:${ALL_FORMS.map((x) => escapeRe(x.f)).join('|')})${NOT_LETTER_AFTER}`, 'iu')

function unitAt(text: string): { unit: AreaUnit; length: number } | null {
  const m = UNIT_RE.exec(text)
  if (!m) return null
  const form = m[0].trim().toLowerCase()
  const hit = ALL_FORMS.find((x) => x.f.toLowerCase() === form)
  return hit ? { unit: hit.unit, length: m[0].length } : null
}

const NUMBER_WORDS = Object.keys(WORD_NUMBERS).sort((a, b) => b.length - a.length).map(escapeRe).join('|')
const MODIFIER_WORDS = Object.keys(MODIFIERS).sort((a, b) => b.length - a.length).map(escapeRe).join('|')
// A quantity: digits (with , and .), or [modifier] number-word, or a bare fraction word.
const QUANTITY = new RegExp(
  `${NOT_LETTER_BEFORE}(?:(${MODIFIER_WORDS})\\s+)?(?:(\\d[\\d,]*(?:\\.\\d+)?)|(${NUMBER_WORDS}))${NOT_LETTER_AFTER}`,
  'giu',
)

function quantityValue(mod: string | undefined, digits: string | undefined, word: string | undefined): number | null {
  let v: number | null = null
  if (digits) v = Number(digits.replace(/,/g, ''))
  else if (word) v = WORD_NUMBERS[word.toLowerCase()] ?? WORD_NUMBERS[word] ?? null
  if (v === null || !Number.isFinite(v)) return null
  if (mod) {
    const delta = MODIFIERS[mod.toLowerCase()] ?? MODIFIERS[mod] ?? 0
    v = v + delta
  }
  return v > 0 ? v : null
}

/** Every "quantity unit" area expression in the text, in order. */
export function parseAreas(input: string): ParsedArea[] {
  const text = normaliseDigits(input)
  const out: ParsedArea[] = []
  for (const m of text.matchAll(QUANTITY)) {
    const value = quantityValue(m[1], m[2], m[3])
    if (value === null) continue
    const after = text.slice((m.index ?? 0) + m[0].length)
    const u = unitAt(after)
    if (!u) continue
    const exact = EXACT_SQM[u.unit]
    out.push({
      value,
      unit: u.unit,
      sqm: exact !== undefined ? Math.round(value * exact * 1000) / 1000 : null,
      needsRegion: exact === undefined,
      raw: input.slice(m.index ?? 0, (m.index ?? 0) + m[0].length + u.length).trim(),
    })
  }
  return out
}

/** The first area in the text, or null. */
export function parseArea(input: string): ParsedArea | null {
  return parseAreas(input)[0] ?? null
}
