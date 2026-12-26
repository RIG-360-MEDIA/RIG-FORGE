/**
 * Figures, dates and times that stand in nothing this job read and that nobody wrote. A made-up rate or setback costs
 * real money, and a small model makes them up in good faith. What can be worked out from known figures nearby is fine.
 * Plain sums only: no clock, no chance.
 */
import { valuesIn, type Values } from './values'

type Figure = Values['numbers'][number]

/** Words of rules, rates and prices: such a figure needs a source even when nothing was read for the job. */
const RULE = /(?<![\p{L}\p{M}])(?:fsi|far|ground cover(?:age)?|set-?backs?|height limits?|by-?e?-?laws?|building code|nbc|norms?|gst|tds|tax(?:es)?|duty|cess|rates?|costs?|prices?|fees?|minimum|maximum|at least|at most|permitted|allowed|permissible|not (?:more|less) than|limits?|per (?:sq\.? ?(?:m|ft|metre|meter|feet|foot)|sqm|sqft|unit|kg|tonne)|न्यूनतम|अधिकतम|सीमा|दर|नियम|शुल्क|कर|जीएसटी|एफएसआई|सेटबैक|कीमत|लागत|niyam|kam se kam|zyada se zyada|daam|keemat|lagat)(?![\p{L}\p{M}])/iu
const MOST_NAMED = 8
const NEAR = 0.005
const DAY = 86_400_000
const MOST_TEXT = 3_000_000

/** A helper's answer may carry this line. Its figures are then not taken for read. */
export const NOWHERE = 'Not found in anything read for this job, so worked out or not checked: '

const FILE_END = /\.(?:pdf|docx?|xlsx?|csv|txt|pptx?|dwg|dxf|rvt|ifc|skp|jpe?g|png|gif|webp|zip|json|html?)$/i
/** Names of files, addresses, ids and drawing numbers hold digits that state nothing. */
const isName = (t: string): boolean =>
  /[@\\_]/.test(t) || FILE_END.test(t) || /^[\w-]{20,}$/.test(t) || (/^[\p{L}]+[-/.:]?\d/u.test(t) && !/^(?:rs|inr|usd|eur|gbp)[.:]?\d/i.test(t) && valuesIn(t).dates.length === 0)
/** The line without links, step names, list numbers, standards and names. */
export const plain = (line: string): string => line
  .replace(/https?:\/\/\S+|\bwww\.\S+/gi, ' ').replace(/\[p?\d+\]/g, ' ').replace(/\bt\d+[a-z]\d+\b/g, ' ')
  .replace(/^\s*(?:\d{1,3}[.)]|[-*•]|#+)\s+/, '').replace(/\b(?:IS|BS|EN|ISO|IEC|ASTM|SP|NBC)[ :-]{0,2}\d[\d.:-]*/g, ' ')
  .replace(/[^\s|()[\]"'“”‘’*`]*[^\s|()[\]"'“”‘’*`.,;:!?]/g, (t) => (/\p{L}|_|@/u.test(t) && /\d/.test(t) && isName(t) ? ' ' : t))

/** All texts and figures in a result, whatever its shape. */
function textOf(v: unknown): string {
  if (typeof v === 'string') return v
  if (typeof v === 'number') return String(v)
  if (Array.isArray(v)) return v.map(textOf).join('\n')
  return v !== null && typeof v === 'object' ? Object.values(v).map(textOf).join('\n') : ''
}

/** Everything the job was given or read. Looked through only when an answer holds a figure that matters. */
export class ReadFigures {
  private texts: string[] = []
  private known: Known | null = null
  add(read: unknown): void {
    const text = textOf(read)
    if (/[\d०-९]/.test(text)) { this.texts.push(text); this.known = null }
  }
  get all(): Known {
    let room = MOST_TEXT
    // The newest first, if it is really too much.
    return (this.known ??= new Known([...this.texts].reverse().filter((t) => (room -= t.length) > -t.length)))
  }
}

const BARE_HOURS = /\b(?:at|between|from|by|after|before|until|till|around) (\d{1,2})(?: ?(?:and|to|or|-|–) ?(\d{1,2}))?(?=$|[?!;)\n]|[.,](?!\d)| (?:on|today|tomorrow|in|sharp|and|or|for|with|o['’]clock)\b)/gim

class Known {
  private readonly units = new Map<string, Set<string | null>>()
  private readonly dates = new Set<string>()
  private readonly times = new Set<string>()
  /** Hours without a half of the day, "between 10 and 6": they may be either. */
  private readonly hours = new Set<number>()
  constructor(texts: readonly string[]) {
    for (const text of texts) {
      const lines = text.split('\n')
      const doubt = valuesIn(lines.filter((l) => l.includes(NOWHERE)).map((l) => l.slice(l.indexOf(NOWHERE) + NOWHERE.length)).join('\n'))
      const v = valuesIn(lines.filter((l) => !l.includes(NOWHERE)).join('\n'))
      v.dates.filter((d) => !doubt.dates.includes(d)).forEach((d) => this.dates.add(d))
      v.times.filter((t) => !doubt.times.includes(t)).forEach((t) => this.times.add(t))
      for (const m of text.matchAll(BARE_HOURS)) for (const h of [m[1], m[2]]) if (h && +h >= 1 && +h <= 12) this.hours.add(+h % 12)
      for (const { n, unit } of v.numbers) if (!doubt.numbers.some((x) => x.n === n)) this.units.set(n, (this.units.get(n) ?? new Set()).add(unit))
    }
  }
  /** A right number with another unit is a wrong fact. Without a unit on one side they may be the same. */
  number({ n, unit }: Figure): boolean {
    const units = this.units.get(n)
    return units !== undefined && (unit === null || units.has(null) || units.has(unit))
  }
  /** Without its year a day is known by any date that ends in it, and a full date by the same day written without one. */
  date = (d: string): boolean => this.dates.has(d) || (d.startsWith('-') ? [...this.dates].some((x) => x.endsWith(d)) : this.dates.has(d.slice(4)))
  time = (t: string): boolean => this.times.has(t) || (t.endsWith(':00') && this.hours.has(+t.slice(0, 2) % 12))
  /** The figures of the same line that say how many days or weeks it is before or after a known date. */
  dateFrom(d: string, by: readonly Figure[]): Figure[] {
    const at = (x: string): number => Date.parse(`${x.startsWith('-') ? `2028${x}` : x}T00:00:00Z`)
    const days = (f: Figure): number => (f.unit === 'week' ? Number(f.n) * 7 : f.unit === 'day' ? Number(f.n) : -1)
    return by.filter((f) => days(f) > 0 && [...this.dates].some((x) => days(f) === Math.abs(at(d) - at(x)) / DAY))
  }
}

/** Counts, page numbers and years are not worth a question. A measure, a share, an amount or a price is. */
function matters({ n, unit }: Figure): boolean {
  const v = Number(n)
  if (unit !== null) return v !== 0 && !(unit === '%' && v === 100) && !(['day', 'week', 'month', 'year'].includes(unit) && v <= 1)
  return n.includes('.') || (v >= 1000 && !(v >= 1900 && v <= 2100))
}

const close = (a: number, b: number): boolean => Number.isFinite(a) && a !== 0 && Math.abs(a - b) <= Math.abs(b) * NEAR
/** Does it follow from two figures of the same line, or is it the sum of the ones above it? */
function workedOut(x: Figure, line: readonly Figure[], above: readonly Figure[]): boolean {
  const v = Number(x.n)
  const known = line.map((f) => Number(f.n)).slice(0, 12)
  for (const [i, a] of known.entries()) for (const [j, b] of known.entries()) {
    if (i !== j && [a + b, a - b, a * b, a / b, (a * b) / 100, a * (1 + b / 100), a * (1 - b / 100), (a / b) * 100].some((r) => close(r, v))) return true
  }
  let sum = 0
  return [...above].reverse().some((f, i) => { sum += Number(f.n); return i > 0 && close(sum, v) })
}

const cellsOf = (line: string): string[] | null => (/^\s*\|.*\|\s*$/.test(line) ? line.trim().slice(1, -1).split('|') : null)
const sentences = (text: string): string[] => text.split('\n').flatMap((l) => (cellsOf(l) ? [l] : l.split(/(?<=[!?।])\s+|(?<=[^\d\s.]\.)\s+(?=[\p{L}\d])/u)))
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** For a person: 6,00,000 and 4 May 2027. */
const grouped = (n: string): string => n.replace(/^\d+/, (w) => (w.length > 4 ? w.replace(/(\d)(?=(?:\d\d)+\d$)/g, '$1,') : w))
const named = (f: Figure): string => `${grouped(f.n)}${f.unit === null ? '' : f.unit === '%' ? '%' : ` ${f.unit}`}`
const dayName = (d: string): string => { const [y, m, day] = d.split('-') as [string, string, string]; return `${Number(day)} ${MONTHS[Number(m) - 1]}${y ? ` ${y}` : ''}` }

export interface Unsourced { value: string; line: string }

/** The number of a heading, "### 1.2 Fee", states nothing. A heading that begins with a measure, "### 1.5 m setback", does. */
const HEAD = /^(\s*#{1,6}\s+[*_]*)(\d{1,2}(?:\.\d{1,2})*)[.)]?\s+(?=[\p{Lu}\p{Lo}"“])/gmu
const TO_HEAD = /(?<![\p{L}\p{M}])(?:see|sections?|headings?|points?|parts?)(?:\s*(?:,|–|-|&|and|to|or)?\s*\d{1,2}(?:\.\d{1,2})*(?![\d%]|\.\d))+/giu
/** The text without the numbers of its own headings, there and where it points to them. */
function withoutHeads(text: string): string {
  const heads = new Set([...text.matchAll(HEAD)].map((m) => m[2]!))
  return heads.size === 0 ? text : text.replace(HEAD, '$1').replace(TO_HEAD, (t) => ((t.match(/\d+(?:\.\d+)*/g) ?? []).every((n) => heads.has(n)) ? ' ' : t))
}

/** What a text states without a source. `strict`: something was read for this job, so its figures should come from there. */
export function unsourced(text: string, read: ReadFigures, strict: boolean): Unsourced[] {
  const found: Unsourced[] = []
  /** Figures that stand above, known or worked out: by column in a table, by unit in plain lines. */
  const above = new Map<string, Figure[]>()
  for (const raw of sentences(withoutHeads(text)).filter((l) => !l.includes(NOWHERE))) {
    const line = plain(raw).trim()
    const v = valuesIn(line)
    if (v.numbers.length + v.dates.length + v.times.length === 0) continue
    const wants = strict || RULE.test(line)
    const tell = (value: string): void => { if (!found.some((f) => f.value === value)) found.push({ value, line }) }
    const cells = cellsOf(line)
    const place = (f: Figure): string => { const at = cells?.findIndex((c) => valuesIn(c).numbers.some((x) => x.n === f.n)) ?? -1; return at >= 0 ? `column ${at}` : `unit ${f.unit ?? ''}` }
    const from = new Map(v.dates.map((d) => [d, read.all.dateFrom(d, v.numbers)]))
    const good = v.numbers.filter((f) => !matters(f) || read.all.number(f) || [...from.values()].some((by) => by.includes(f)))
    for (const f of v.numbers.filter((x) => !good.includes(x))) {
      if (workedOut(f, good, above.get(place(f)) ?? [])) good.push(f)
      else if (wants) tell(named(f))
    }
    for (const f of good) above.set(place(f), [...(above.get(place(f)) ?? []), f])
    if (!wants) continue
    // "25 October to 25 December": whole months back from a day that is known.
    const wholeMonths = (d: string): boolean => v.dates.some((x) => x !== d && x.slice(-2) === d.slice(-2) && read.all.date(x))
    for (const d of v.dates) if (!read.all.date(d) && from.get(d)!.length === 0 && !wholeMonths(d)) tell(dayName(d))
    if (strict) for (const t of v.times) if (!read.all.time(t)) tell(t)
  }
  return found
}

export const nowhereLine = (found: readonly Unsourced[]): string | null =>
  found.length === 0 ? null : `${NOWHERE}${found.slice(0, MOST_NAMED).map((f) => f.value).join('; ')}${found.length > MOST_NAMED ? `; and ${found.length - MOST_NAMED} more` : ''}.`

/** What would go out: the texts and figures of the action, one per line. */
export const outgoingText = (args: unknown): string => textOf(args)
