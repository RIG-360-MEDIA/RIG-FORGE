/**
 * Figures, dates and times in one plain form, so "5,00,000", "5 lakh" and "Rs. 500000" are the same amount and "15.01.2027"
 * is 15 January 2027. Dates are read the Indian way: day, month, year. Plain sums only: no clock, no chance.
 */
const MONTHS: ReadonlyArray<readonly [string, number]> = [
  ['jan(?:uary)?|जनवरी', 1], ['feb(?:ruary)?|फ़?रवरी|फरवरी', 2], ['mar(?:ch)?|मार्च', 3], ['apr(?:il)?|अप्रैल', 4], ['may|मई', 5], ['june?|जून', 6], ['july?|जुलाई', 7], ['aug(?:ust)?|अगस्त', 8],
  ['sept?(?:ember)?|सितंबर|सितम्बर', 9], ['oct(?:ober)?|अक्टूबर|अक्तूबर', 10], ['nov(?:ember)?|नवंबर|नवम्बर', 11], ['dec(?:ember)?|दिसंबर|दिसम्बर', 12],
]
const MONTH = `(${MONTHS.map(([m]) => m).join('|')})`
const EDGE = '(?![\\p{L}\\p{M}\\p{N}])'
const monthOf = (s: string): number => MONTHS.find(([m]) => new RegExp(`^(?:${m})$`, 'iu').test(s))?.[1] ?? 0
const TIMES: Record<string, number> = { thousand: 1e3, hazar: 1e3, 'हज़ार': 1e3, 'हजार': 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, 'लाख': 1e5, million: 1e6, crore: 1e7, crores: 1e7, cr: 1e7, 'करोड़': 1e7, billion: 1e9 }
/** What is counted. A right number with the wrong unit is a wrong fact. */
const UNITS: ReadonlyArray<readonly [string, string]> = [
  ['%', '%|percent|per cent|प्रतिशत|फ़?ीसदी'], ['sqm', 'sq\\.? ?(?:m|metres?|meters?|mtrs?)|square (?:metres?|meters?)|m2|वर्ग मीटर'], ['sqft', 'sq\\.? ?(?:ft|feet)\\.?|square f(?:ee|oo)t|sft|वर्ग फ़?ुट'], ['mm', 'mm'], ['cm', 'cms?'], ['km', 'kms?'],
  ['m', 'm|metres?|meters?|mtrs?|मीटर'], ['ft', 'ft|feet|foot|फ़?ुट'], ['in', 'inch(?:es)?'], ['day', 'days?|दिन'], ['week', 'weeks?|सप्ताह'], ['month', 'months?|महीने|महीना|माह'], ['year', 'years?|yrs?|वर्ष|साल'], ['hour', 'hours?|घंटे'],
  ['kg', 'kgs?'], ['tonne', 'tonnes?|tons?|mt'], ['acre', 'acres?|एकड़'], ['ha', 'ha|hectares?|हेक्टेयर'],
]
const UNIT = UNITS.map(([, u]) => u).join('|')
const unitOf = (s: string | undefined): string | null => (s ? UNITS.find(([, u]) => new RegExp(`^(?:${u})$`, 'iu').test(s))?.[0] ?? null : null)
/** Numbers written as words. They count only in front of what is counted: "sixty days", and never "one of them". */
const ONES = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
const HINDI_WORDS: Record<string, number> = { 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'छः': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10, 'बारह': 12, 'पंद्रह': 15, 'पन्द्रह': 15, 'बीस': 20, 'इक्कीस': 21, 'तीस': 30, 'पैंतालीस': 45, 'साठ': 60, 'नब्बे': 90, 'सौ': 100 }
const COUNTED = 'days?|weeks?|months?|years?|hours?|met(?:re|er)s?|feet|foot|per ?cent|rupees|दिनों|दिन|सप्ताह|महीने|महीना|माह|वर्षों|वर्ष|साल|घंटे|मीटर|प्रतिशत|रुपये'
const [BEFORE, ONE] = ['(?<![\\p{L}\\p{M}\\p{N}-])', `(?:${ONES.join('|')})`]
const SPELLED = new RegExp(`${BEFORE}(?:(${ONES.slice(0, 9).join('|')}) hundred(?: and)?(?: (?=\\p{L}+[ -])| ?))?(?:(${TENS.join('|')})(?:[ -](${ONES.slice(0, 9).join('|')}))?|(${ONE}))?(?=[ -]?(?:\\(\\d+\\) ?)?(?:${COUNTED})(?![\\p{L}\\p{M}\\p{N}]))`, 'giu')
const SPELLED_HINDI = new RegExp(`${BEFORE}(${Object.keys(HINDI_WORDS).join('|')})(?= (?:\\(\\d+\\) ?)?(?:${COUNTED})(?![\\p{L}\\p{M}\\p{N}]))`, 'gu')
const IN_BRACKETS = new RegExp(`(?:(?<![\\d.,])\\d+ ?)?\\((\\d+)\\) ?(?=(?:${COUNTED})(?![\\p{L}\\p{M}\\p{N}]))`, 'giu')
const no = (list: readonly string[], w: string | undefined): number => (w ? list.indexOf(w.toLowerCase()) + 1 : 0)
/** "within sixty (60) days" as "within 60 days". Laws write their periods in words, and people ask in figures. */
export const inFigures = (s: string): string => plainDigits(s).replace(/\s+/g, ' ')
  .replace(SPELLED, (all: string, hundreds?: string, tens?: string, ones?: string, alone?: string) => { const n = no(ONES, hundreds) * 100 + (tens ? (no(TENS, tens) + 1) * 10 : 0) + no(ONES, ones) + no(ONES, alone); return n > 0 ? String(n) : all })
  .replace(SPELLED_HINDI, (_all, w: string) => String(HINDI_WORDS[w])).replace(IN_BRACKETS, '$1 ')

const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']

export interface Values { dates: string[]; times: string[]; numbers: Array<{ n: string; unit: string | null }> }

const two = (n: number): string => String(n).padStart(2, '0')
/** Null when no such day exists. Without a year it stands as "-01-15". */
function day(d: number, m: number, y: string | undefined): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null
  return `${y ? (y.length === 2 ? `20${y}` : y) : ''}-${two(m)}-${two(d)}`
}
/** 0-9 in place of Hindi digits, and marks that only look different. */
const plainDigits = (s: string): string => s.normalize('NFKC').replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x966)).replace(/[\u200b-\u200d\ufeff\u00ad]/g, '')

const DIGITS: Record<string, string> = Object.fromEntries([...'०१२३४५६७८९'].map((c, i) => [c, String(i)]))

/** The same words are the same words, whatever the line breaks, quote marks, dashes, link numbers or table lines. */
export const plainWords = (s: string): string =>
  s.normalize('NFKC').replace(/[०-९]/g, (c) => DIGITS[c]!).replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2').replace(/ ?\[(?:page )?\d+\]/g, ' ').toLowerCase()
    .replace(/[\u2018\u2019\u201b\u2032`]/g, "'").replace(/[\u201c\u201d\u2033]/g, '"').replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[|#*•]/g, ' ').replace(/[\u200b-\u200d\ufeff\u00ad]/g, '').replace(/\s+/g, ' ').replace(/ ([,.;:!?)])/g, '$1').trim()

export function valuesIn(text: string): Values {
  const dates: string[] = []
  const times: string[] = []
  const numbers: Values['numbers'] = []
  // What was understood is taken out, so the parts of a date are not counted as numbers as well.
  const take = (s: string, re: RegExp, read: (...g: string[]) => string | null, into: string[]): string => s.replace(re, (all: string, ...g: unknown[]) => {
    const v = read(...(g as string[]))
    if (v === null) return all
    into.push(v)
    return ' ; '
  })
  let s = plainDigits(text)
  s = take(s, /(?<![\d.,/-])(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g, (y, m, d) => day(+d!, +m!, y), dates)
  s = take(s, /(?<![\d.,/-])(\d{1,2}) ?[./-] ?(\d{1,2}) ?[./-] ?(\d{4}|\d{2})(?![\d/])/g, (a, b, y) => day(+a!, +b!, y) ?? day(+b!, +a!, y), dates)
  s = take(s, new RegExp(`(?<![\\d.,])(\\d{1,2})(?:st|nd|rd|th)?[\\s.\\-/]*(?:of )?${MONTH}${EDGE}(?:[\\s.,\\-/'’]*(\\d{4})(?!\\d)| ?[\\-/'’](\\d{2})(?!\\d))?`, 'giu'), (d, m, y, short) => day(+d!, monthOf(m!), y ?? short), dates)
  s = take(s, new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${MONTH}\\.? (\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])(?:,? (\\d{4})(?!\\d))?`, 'giu'), (m, d, y) => day(+d!, monthOf(m!), y), dates)
  const clock = (h: string | undefined, m: string | undefined, half: string | undefined): string | null => {
    const hour = +h! % (half ? 12 : 100) + (half?.toLowerCase().startsWith('p') ? 12 : 0)
    return hour > 24 || +(m ?? 0) > 59 ? null : `${two(hour)}:${m ?? '00'}`
  }
  // "3:30–4:30 pm" is in the afternoon twice; "11:30–12:30 pm" is not. A spaced hyphen after a bare number may be anything: "Plot 12 - 4 pm".
  s = s.replace(/(?<![\d.,:])(\d{1,2})(?:[:.](\d{2}))?( ?(?:–|—|to|till|until) ?| ?- ?)(\d{1,2})((?:[:.]\d{2})? ?)([ap])(\.?m\b)/gi, (all: string, h: string, m: string | undefined, dash: string, h2: string, rest: string, half: string, end: string) => {
    if (+h < 1 || +h > 12 || +h2 < 1 || +h2 > 12 || (m === undefined && / - ?/.test(dash))) return all
    const at = (x: string, y: string | undefined): number => (+x % 12) * 60 + +(y ?? 0)
    const own = at(h, m) < at(h2, /\d{2}/.exec(rest)?.[0]) ? half : half.toLowerCase() === 'p' ? 'a' : 'p'
    return `${h}:${m ?? '00'} ${own}m ; ${h2}${rest}${half}${end}`
  })
  s = take(s, /(?<![\d.,:])(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})? ?([ap]\.?m\b\.?)/gi, (h, m, half) => clock(h, m, half), times)
  s = take(s, /(?<![\d.,:])(\d{1,2}):(\d{2})(?::\d{2})?(?![\d:])/g, (h, m) => clock(h, m, undefined), times)
  s = take(s, /(?<![\d.,:])(\d{1,2})\.?(\d{2}) ?(?:hrs?|hours|बजे)(?![\p{L}\p{M}])/giu, (h, m) => clock(h, m, undefined), times)
  for (const m of s.matchAll(FIGURE)) {
    const [n, unit] = [amount(m[1]!, m[2]), unitOf(m[3])]
    if (!numbers.some((x) => x.n === n && x.unit === unit)) numbers.push({ n, unit })
  }
  return { dates: [...new Set(dates)], times: [...new Set(times)], numbers }
}

const FIGURE = new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)(?:[ -]?(${Object.keys(TIMES).join('|')})${EDGE})?(?:[ -]?(${UNIT})${EDGE})?`, 'giu')
function amount(raw: string, times: string | undefined): string {
  const n = raw.replace(/,/g, '').replace(/^0+(?=\d)/, '')
  const plain = n.includes('.') ? n.replace(/0+$/, '').replace(/\.$/, '') : n
  if (!times) return plain
  const size = String(TIMES[times.toLowerCase()] ?? 1).length - 1
  // Moving the point in the written number keeps every digit, where a sum would round.
  const [whole, part = ''] = plain.split('.') as [string, string?]
  const moved = `${whole}${part.slice(0, size).padEnd(size, '0')}`.replace(/^0+(?=\d)/, '')
  return part.length > size ? `${moved}.${part.slice(size)}` : moved
}

const sameUnit = (a: string | null, b: string | null): boolean => a === null || b === null || a === b

/** Is every figure, date and time of `claim` also in `source`? A year or a day that is only in the claim is not. */
export function heldBy(claim: string, source: string): boolean {
  const [c, s] = [valuesIn(inFigures(claim)), valuesIn(inFigures(source))]
  const words = new Set(inFigures(source).toLowerCase().match(/[a-z]+/g) ?? [])
  const dates = c.dates.every((d) => s.dates.some((x) => x === d || (d.startsWith('-') && x.endsWith(d))))
  // "2027" alone is held by "15.01.2027", and 15 by nothing but 15.
  const years = new Set(s.dates.map((d) => d.slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))
  const numbers = c.numbers.every(({ n, unit }) => s.numbers.some((x) => x.n === n && sameUnit(x.unit, unit)) || (unit === null && years.has(n)) || (Number(n) <= 12 && words.has(SMALL[Number(n)] ?? '-')))
  return dates && numbers && c.times.every((t) => s.times.includes(t))
}

/** For whole sentences about one thing: they differ only when both name figures and neither holds the other's. */
export const agreeOnFigures = (a: string, b: string): boolean => !hasFigures(a) || !hasFigures(b) || heldBy(a, b) || heldBy(b, a)
const hasFigures = (s: string): boolean => { const v = valuesIn(s); return v.dates.length + v.times.length + v.numbers.length > 0 }

/** The same value, however it is written. Words are compared without capitals, marks and small filling words. */
export function sameValue(a: string, b: string): boolean {
  const [x, y] = [valuesIn(inFigures(a)), valuesIn(inFigures(b))]
  const figures = (v: Values): number => v.dates.length + v.times.length + v.numbers.length
  const alike = <T>(p: readonly T[], q: readonly T[], same: (m: T, n: T) => boolean): boolean => p.every((m) => q.some((n) => same(m, n))) && q.every((n) => p.some((m) => same(m, n)))
  const times = x.times.length === 0 || y.times.length === 0 || alike(x.times, y.times, (m, n) => m === n)
  // The day decides: "15 January 2027" and "15 Jan, extended by 7 days" name the same last date.
  if (x.dates.length > 0 && y.dates.length > 0) return times && alike(x.dates, y.dates, (m, n) => m === n || (m.startsWith('-') && n.endsWith(m)) || (n.startsWith('-') && m.endsWith(n)))
  if (figures(x) > 0 && figures(y) > 0) return times && x.dates.length === y.dates.length && alike(x.numbers, y.numbers, (m, n) => m.n === n.n && sameUnit(m.unit, n.unit))
  const bare = (s: string): string => (plainDigits(s).toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter((w) => !['the', 'a', 'an', 'of', 'is', 'are', 'and', 'ltd', 'limited', 'pvt', 'private', 'rs', 'inr'].includes(w)).join(' ')
  const [p, q] = [bare(a), bare(b)]
  return p === q || (figures(x) + figures(y) === 0 && p !== '' && q !== '' && (` ${p} `.includes(` ${q} `) || ` ${q} `.includes(` ${p} `)) && !NOT.test(a) && !NOT.test(b))
}
/** A word that turns the meaning round. */
export const NOT = /(?<![\p{L}\p{M}])(?:not|no|never|none|nor|without|cannot|isn['’]t|won['’]t|don['’]t|doesn['’]t|नहीं|नही|न|मत|nahi|nahin)(?![\p{L}\p{M}])/iu
