/**
 * Real dates for bylaws documents (client brief 30 Nov 2026, step 1; gaps B7,
 * I-5). The year guessed from a file or folder name (lib/rag/years.ts) put
 * every file in "Master Plan 2025/" at 2025 and never dated a file with no
 * year in its name. This reads the dates a document prints about itself on
 * its title page, in English and Hindi:
 *
 *   "Notification No. 1567/V-2/2016 dated 30 June, 2016"
 *   "शासनादेश संख्या 234/आठ-3-22-45 वि0/2022, दिनांक 07 जनवरी, 2022"
 *   "अधिसूचना ... दिनांक: ०७.०१.२०२२", "with effect from 01.04.2025",
 *   "उत्तराखण्ड गजट, असाधारण ... देहरादून, शुक्रवार, 22 मार्च, 2019 ई0"
 *
 * and, only when the title page gives none, falls back to the file name and
 * then the folder, marked as estimated. Dates the page quotes about OTHER
 * documents ("in supersession of notification ... dated 2011", "पत्र संख्या
 * ... के क्रम में") are not the document's own date; they are returned
 * separately as references (evidence for supersession links).
 *
 * Pure functions: text in, dates out, every choice with its quote.
 */
import { normaliseDigits } from '@/lib/privacy/sensitive'
import { yearInName, yearInText } from '@/lib/rag/years'

export type DateSource = 'title_page' | 'gazette_ref' | 'file_name_estimated' | 'folder_estimated' | 'manual'

export const DATE_SOURCES: readonly DateSource[] = ['title_page', 'gazette_ref', 'file_name_estimated', 'folder_estimated', 'manual']

/** Sources read from the document itself; the others are estimates. */
export const isEstimated = (s: DateSource | null | undefined): boolean => s === 'file_name_estimated' || s === 'folder_estimated'

export type DateKind = 'effective' | 'notification' | 'government_order' | 'amended' | 'gazette' | 'dated' | 'reference' | 'unmarked' | 'amended_upto'

export interface DateFinding {
  /** YYYY-MM-DD */
  date: string
  kind: DateKind
  /** The words around the date, as printed (digits as written). */
  quote: string
  notificationNo?: string
}

export interface TitlePageDates {
  effectiveFrom: string | null
  gazetteDate: string | null
  notificationNo: string | null
  dateSource: DateSource | null
  evidence: string | null
  /** Every date found, own and referenced, in reading order. */
  findings: DateFinding[]
}

const EN_MONTHS: Array<[RegExp, number]> = [
  [/^jan/i, 1], [/^feb/i, 2], [/^mar/i, 3], [/^apr/i, 4], [/^may/i, 5], [/^jun/i, 6],
  [/^jul/i, 7], [/^aug/i, 8], [/^sep/i, 9], [/^oct/i, 10], [/^nov/i, 11], [/^dec/i, 12],
]
const HI_MONTHS: Array<[RegExp, number]> = [
  [/^जनवरी/, 1], [/^फ़?रवरी/, 2], [/^मार्च/, 3], [/^अप्रै?े?ल/, 4], [/^मई/, 5], [/^जून/, 6],
  [/^जुलाई/, 7], [/^अगस्त/, 8], [/^सितम्?ं?बर/, 9], [/^अक्टूबर|^अक्तूबर/, 10], [/^नवम्?ं?बर/, 11], [/^दिसम्?ं?बर/, 12],
]
const EN_MONTH = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`
const HI_MONTH = String.raw`(?:जनवरी|फ़?रवरी|मार्च|अप्रैल|अप्रेल|मई|जून|जुलाई|अगस्त|सितम्बर|सितंबर|अक्टूबर|अक्तूबर|नवम्बर|नवंबर|दिसम्बर|दिसंबर)`

function monthOf(word: string): number | null {
  for (const [re, m] of [...EN_MONTHS, ...HI_MONTHS]) if (re.test(word)) return m
  return null
}

const pad = (n: number) => String(n).padStart(2, '0')

/** A real calendar date from 1950 up to `today`, as YYYY-MM-DD; else null. */
export function isoDate(y: number, m: number, d: number, today = new Date()): string | null {
  if (y < 100) y += y >= 50 ? 1900 : 2000
  if (y < 1950 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCMonth() !== m - 1) return null // 31.02 and the like
  const iso = `${y}-${pad(m)}-${pad(d)}`
  return iso <= today.toISOString().slice(0, 10) ? iso : null
}

interface RawDate { date: string; at: number; end: number; text: string }

/** Every full date (day, month and year) in `text` (ASCII digits). */
function datesIn(text: string, today: Date): RawDate[] {
  const out: RawDate[] = []
  const take = (m: RegExpMatchArray, iso: string | null) => {
    if (!iso) return
    const at = m.index ?? 0
    // A Saka-era date ("चैत्र 01, 1941 शक") is not a Gregorian one.
    if (/^\s*(?:शक|saka)/i.test(text.slice(at + m[0].length, at + m[0].length + 8))) return
    if (out.some((o) => at < o.end && o.at < at + m[0].length)) return
    out.push({ date: iso, at, end: at + m[0].length, text: m[0] })
  }
  // 07.01.2022, 07-01-2022, 07/01/2022, 7.1.22 (two-digit years only after "dated"/"दिनांक"/"dt").
  // The same separator twice: "5-2/2013" in "संख्या-888 / 5-2/2013-55" is a file number, not a date.
  for (const m of text.matchAll(/(?<![\d.\/-])(\d{1,2})\s?([.\/-])\s?(\d{1,2})\s?\2\s?(\d{4}|\d{2})(?![\d])(?!\s?[-\/]\s?\d)/g)) {
    const shortYear = m[4]!.length === 2
    const lead = text.slice(Math.max(0, (m.index ?? 0) - 14), m.index)
    if (shortYear && !/(?:dated|dt\.?|दिनांक|दि0)\s*[:ः-]?\s*$/i.test(lead)) continue
    // "Table 3.2.2016", "clause 4.1.1998": a clause number, not a date.
    if (/(?:table|clause|section|para(?:graph)?|rule|chapter|figure|item|annex(?:ure)?|सारणी|तालिका|प्रस्तर|धारा|नियम)\s*(?:no\.?)?\s*$/i.test(lead)) continue
    take(m, isoDate(Number(m[4]), Number(m[3]), Number(m[1]), today))
  }
  // 30 June, 2016 / 30th June 2016 / 07 जनवरी, 2022
  const dmy = new RegExp(String.raw`(?<!\d)(\d{1,2})(?:st|nd|rd|th)?\s*(${EN_MONTH}|${HI_MONTH})\s*,?\s*(\d{4})(?!\d)`, 'giu')
  for (const m of text.matchAll(dmy)) {
    const mo = monthOf(m[2]!)
    if (mo) take(m, isoDate(Number(m[3]), mo, Number(m[1]), today))
  }
  // June 30, 2016
  const mdy = new RegExp(String.raw`(?<![\p{L}])(${EN_MONTH})\s+(\d{1,2})(?:st|nd|rd|th)?\s*,\s*(\d{4})(?!\d)`, 'giu')
  for (const m of text.matchAll(mdy)) {
    const mo = monthOf(m[1]!)
    if (mo) take(m, isoDate(Number(m[3]), mo, Number(m[2]), today))
  }
  return out.sort((a, b) => a.at - b.at)
}

/** What the words before a date say it is. Order matters: a reference to
 * another document wins over the kind of that document. */
const KIND_BEFORE: Array<[RegExp, DateKind]> = [
  [/in\s+supersession\s+of|superseding|in\s+(?:partial\s+)?(?:modification|cancellation|continuation|pursuance)\s+of|(?:published|issued)\s+vide|के\s+अधिक्रमण|अधिक्रमित\s+करते|with\s+reference\s+to|reference\s*:|ref\.?\s*:|read\s+with|vide\s+letter|letter\s+no|पत्र\s*(?:संख्या|सं0|सं\.)|पत्रांक|के\s+क्रम\s+में|संदर्भ|सन्दर्भ|previous|earlier/i, 'reference'],
  [/with\s+effect\s+from|w\.?\s*e\.?\s*f\.?|come\s+into\s+force|came\s+into\s+force|in\s+force\s+from|effective\s+(?:from|date)|प्रवृत्त|लागू\s+(?:होगी|होंगे|होगा|होंगी)|प्रभावी/i, 'effective'],
  [/as\s+amended\s+(?:up\s*to|upto|till)|यथा\s*संशोधित/i, 'amended_upto'],
  [/amended\s+vide|amendment\s+(?:no|notification)|संशोधित|संशोधन/i, 'amended'],
  [/शासनादेश|government\s+order|\bg\.?\s?o\.?(?![a-z])|office\s+memorandum|कार्यालय\s+ज्ञाप/i, 'government_order'],
  [/notification|अधिसूचना|विज्ञप्ति/i, 'notification'],
  [/gazette|गजट|राजपत्र|असाधारण|extraordinary/i, 'gazette'],
  [/dated|\bdt\.?|दिनांक|दि0|date\s*:/i, 'dated'],
]

const REFERENCE_AFTER = /^\s*(?:ई0|ई\.)?\s*(?:के\s+द्वारा|के\s+(?:क्रम|अधिक्रमण|संदर्भ|सन्दर्भ|अनुक्रम)|द्वारा\s+(?:अधिक्रमित|निर्गत\s+.{0,20}के\s+क्रम)|को\s+अधिक्रमित|which\s+(?:is|stands)\s+superseded|is\s+hereby\s+superseded|stands\s+superseded)/iu

/** How far back from a date its words are read, in characters. */
const CONTEXT_BEFORE = 140

/** `before` is only the words since the previous date (see parseTitlePageDates):
 * the second date in "Notification ... dated 2016, amended vide ... dated
 * 2019" is the amendment's. A reference marker anywhere in that clause makes
 * the date a reference; otherwise the nearest marker decides, "dated" (a
 * connector) only when there is no other. */
function kindOf(before: string): DateKind {
  const near = before.split(/\n\s*\n/).pop() ?? before
  let best: { kind: DateKind; at: number } | null = null
  for (const [re, kind] of KIND_BEFORE) {
    const all = [...near.matchAll(new RegExp(re.source, 'giu'))]
    const last = all[all.length - 1]
    if (!last) continue
    if (kind === 'reference') return 'reference'
    const at = last.index ?? 0
    if (kind === 'dated') { best = best ?? { kind, at: -1 }; continue }
    if (!best || at > best.at) best = { kind, at }
  }
  // No marker at all ("the Joint Session of Parliament on 9th June, 2014", an
  // e-mail header): a date in the prose, not the document's own.
  return best?.kind ?? 'unmarked'
}

/** "Notification No. 1567/V-2/2016", "शासनादेश संख्या 234/आठ-3-22": the number printed before a date. */
const NUMBER_BEFORE = /(?:notification|अधिसूचना|शासनादेश|g\.?\s?o\.?|office\s+memorandum|कार्यालय\s+ज्ञाप|order)\s*(?:no\.?|number|संख्या|सं0|सं\.|क्रमांक)\s*[:ः.-]?\s*([^\s,;:]+(?:\s?[\/-]\s?[^\s,;:]+)*)/giu

function numberBefore(before: string): string | undefined {
  const all = [...before.matchAll(NUMBER_BEFORE)]
  const last = all[all.length - 1]
  const n = last?.[1]?.replace(/[,;:.]+$/, '').trim()
  return n && /\d/.test(n) && n.length <= 60 ? n : undefined
}

/** How far from the top a date is the document's letter-head date. */
const HEADER_CHARS = 600

/** How much of the document is read for its own dates: its title page. */
export const TITLE_PAGE_CHARS = 3000

/**
 * The dates a document prints about itself on its title page.
 * effectiveFrom: an explicit "with effect from" date; else the latest own
 * notification, G.O. or "as amended up to" date (a compiled edition's
 * version date); else a gazette date; else the first "dated" date.
 */
export function parseTitlePageDates(text: string, today = new Date()): TitlePageDates {
  const t = normaliseDigits(text.slice(0, TITLE_PAGE_CHARS).normalize('NFC'))
  const findings: DateFinding[] = []
  const positions = new Map<DateFinding, number>()
  let prevEnd = 0
  for (const d of datesIn(t, today)) {
    const before = t.slice(Math.max(prevEnd, d.at - CONTEXT_BEFORE), d.at)
    prevEnd = d.end
    // Hindi puts the reference after the date: "... दिनांक 30.06.2016 के क्रम में".
    const after = t.slice(d.end, d.end + 40)
    const kind = REFERENCE_AFTER.test(after) ? 'reference' : kindOf(before)
    const quote = t.slice(Math.max(0, d.at - 60), Math.min(t.length, d.end + 10)).replace(/\s+/g, ' ').trim()
    const notificationNo = kind === 'reference' ? undefined : numberBefore(before)
    const f: DateFinding = { date: d.date, kind, quote, ...(notificationNo ? { notificationNo } : {}) }
    positions.set(f, d.at)
    findings.push(f)
  }
  const own = findings.filter((f) => f.kind !== 'reference' && f.kind !== 'unmarked')
  const latest = (fs: DateFinding[]) => fs.reduce<DateFinding | null>((best, f) => (!best || f.date > best.date ? f : best), null)
  const effective = latest(own.filter((f) => f.kind === 'effective')) ?? latest(own.filter((f) => f.kind === 'amended_upto'))
  // The letter head: the first own date near the top ("संख्या ... देहरादून,
  // दिनांक 07 जनवरी, 2022", "Notification No. ... dated ..."). Later G.O. and
  // notification dates in the body are usually the orders it refers to.
  const first = own[0]
  const header = first && (positions.get(first) ?? Infinity) < HEADER_CHARS ? first : null
  const issued = latest(own.filter((f) => f.kind === 'notification' || f.kind === 'government_order' || f.kind === 'amended'))
  const gazette = latest(own.filter((f) => f.kind === 'gazette'))
  const dated = own.find((f) => f.kind === 'dated') ?? null
  const chosen = effective ?? header ?? issued ?? dated ?? gazette
  const notificationNo = (issued ?? effective ?? dated)?.notificationNo ?? own.find((f) => f.notificationNo)?.notificationNo ?? null
  if (!chosen) return { effectiveFrom: null, gazetteDate: null, notificationNo, dateSource: null, evidence: null, findings }
  const why: Record<DateKind, string> = {
    effective: 'in force from', notification: 'notification date', government_order: 'G.O. date', amended: 'as amended up to',
    gazette: 'gazette date', dated: 'dated', reference: 'reference', unmarked: 'unmarked', amended_upto: 'as amended up to',
  }
  return {
    effectiveFrom: chosen.date,
    gazetteDate: gazette?.date ?? null,
    notificationNo,
    dateSource: chosen.kind === 'gazette' ? 'gazette_ref' : 'title_page',
    evidence: `${why[chosen.kind]} on the title page: "${chosen.quote}"`,
    findings,
  }
}

/** A full date written in a file or folder name: "G-O-07-01-2022.pdf",
 * "notification_30.06.2016.pdf", "20250416_bylaws.pdf". */
export function dateInName(name: string, today = new Date()): string | null {
  const n = normaliseDigits(name)
  const stamp = /(?<!\d)((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/.exec(n)
  if (stamp) {
    const iso = isoDate(Number(stamp[1]), Number(stamp[2]), Number(stamp[3]), today)
    if (iso) return iso
  }
  const dmy = /(?<!\d)(\d{1,2})[.\-_ ](\d{1,2})[.\-_ ]((?:19|20)\d{2})(?!\d)/.exec(n)
  if (dmy) return isoDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]), today)
  return null
}

export interface DocumentDate {
  effectiveFrom: string | null
  gazetteDate: string | null
  notificationNo: string | null
  /** Only a year is known (an estimate from a name). */
  year: number | null
  dateSource: DateSource | null
  evidence: string
  findings: DateFinding[]
}

/**
 * The best date for a document: its title page; else a full date or a year
 * in its file name (estimated); else in its innermost dated folder (estimated).
 */
export function documentDate(path: string, titlePage: string, today = new Date()): DocumentDate {
  const page = parseTitlePageDates(titlePage, today)
  const parts = path.split('/').filter(Boolean)
  const file = parts[parts.length - 1] ?? ''
  if (page.effectiveFrom) {
    // The name disagrees: kept as the page says, flagged for the reviewer.
    const named = dateInName(file, today)
    const conflict = named && named !== page.effectiveFrom ? `; the file name says ${named}: check which is right` : ''
    return { ...page, year: Number(page.effectiveFrom.slice(0, 4)), evidence: `${page.evidence ?? ''}${conflict}` }
  }
  const base = { gazetteDate: page.gazetteDate, notificationNo: page.notificationNo, findings: page.findings }
  const fullInFile = dateInName(file, today)
  if (fullInFile) return { ...base, effectiveFrom: fullInFile, year: Number(fullInFile.slice(0, 4)), dateSource: 'file_name_estimated', evidence: `date in the file name "${file}" (estimated)` }
  const yearInFile = yearInName(file)
  if (yearInFile) return { ...base, effectiveFrom: null, year: yearInFile, dateSource: 'file_name_estimated', evidence: `year in the file name "${file}" (estimated)` }
  for (let i = parts.length - 2; i >= 0; i--) {
    const y = yearInName(parts[i]!)
    if (y) return { ...base, effectiveFrom: null, year: y, dateSource: 'folder_estimated', evidence: `year in the folder "${parts[i]}" (estimated: other files kept there may be older)` }
  }
  // Last: a year printed on the title page without a full date ("Bye-laws
  // 2016 (as amended up to 2023)"): the document's own words, year only.
  const printed = yearInText(titlePage)
  if (printed) return { ...base, effectiveFrom: null, year: printed, dateSource: 'title_page', evidence: `year ${printed} printed on the title page (no full date)` }
  return { ...base, effectiveFrom: null, year: null, dateSource: null, evidence: 'no date on the title page, in the file name or in a folder name' }
}

/** "07 Jan 2022" for a person; Hindi month names for a Hindi answer. */
export function formatDate(iso: string, hindi = false): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  const en = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const hi = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर']
  return `${pad(d)} ${(hindi ? hi : en)[m - 1]} ${y}`
}
