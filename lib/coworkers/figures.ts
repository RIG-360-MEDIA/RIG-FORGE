/**
 * Figures, dates and times that stand in nothing this job read and that nobody wrote. A made-up rate or setback costs
 * real money, and a small model makes them up in good faith. What can be worked out from known figures nearby is fine.
 * Plain sums only: no clock, no chance.
 */
import { valuesIn, type Values } from './values'

type Figure = Values['numbers'][number]

/** Words of rules, rates and prices: such a figure needs a source even when nothing was read for the job. */
const RULE = /(?<![\p{L}\p{M}])(?:fsi|far|ground cover(?:age)?|set-?backs?|height limits?|by-?e?-?laws?|building code|nbc|is[ -]?\d{3,5}|norms?|gst|tds|tax(?:es)?|duty|cess|stamp duty|rates?|costs?|prices?|fees?|minimum|maximum|at least|at most|permitted|allowed|permissible|not (?:more|less) than|limits?|per (?:sq\.? ?(?:m|ft|metre|meter|feet|foot)|sqm|sqft|unit|kg|tonne)|न्यूनतम|अधिकतम|सीमा|दर|नियम|शुल्क|कर|जीएसटी|एफएसआई|सेटबैक|कीमत|लागत|niyam|kam se kam|zyada se zyada|daam|keemat|lagat)(?![\p{L}\p{M}])/iu
const MOST_NAMED = 8
const NEAR = 0.005
const DAY = 86_400_000

/** A helper's answer may carry this line. Its figures are then not taken for read. */
export const NOWHERE = 'Not found in anything read for this job, so worked out or not checked: '

/** Everything the job was given or read. Looked through only when an answer holds a figure that matters. */
export class ReadFigures {
  private texts: string[] = []
  private known: Known | null = null
  add(text: string): void {
    if (/[\d०-९]/.test(text)) { this.texts.push(text); this.known = null }
  }
  get all(): Known { return (this.known ??= new Known(this.texts)) }
}

class Known {
  private readonly units = new Map<string, Set<string | null>>()
  private readonly doubted = new Set<string>()
  private readonly dates = new Set<string>()
  private readonly times = new Set<string>()
  constructor(texts: readonly string[]) {
    for (const text of texts) {
      for (const line of text.split('\n').filter((l) => l.includes(NOWHERE))) for (const n of valuesIn(line.slice(line.indexOf(NOWHERE) + NOWHERE.length)).numbers) this.doubted.add(n.n)
      const v = valuesIn(text.split('\n').filter((l) => !l.includes(NOWHERE)).join('\n'))
      v.dates.forEach((d) => this.dates.add(d))
      v.times.forEach((t) => this.times.add(t))
      for (const { n, unit } of v.numbers) this.units.set(n, (this.units.get(n) ?? new Set()).add(unit))
    }
  }
  number({ n, unit }: Figure): boolean {
    const units = this.units.get(n)
    if (this.doubted.has(n) || !units) return false
    return unit === null || units.has(null) || units.has(unit)
  }
  /** Without its year a day is known by any date that ends in it, and a full date by the same day written without one. */
  date(d: string): boolean {
    return this.dates.has(d) || (d.startsWith('-') ? [...this.dates].some((x) => x.endsWith(d)) : this.dates.has(d.slice(4)))
  }
  time = (t: string): boolean => this.times.has(t)
  /** So many days or weeks before or after a known date. */
  dateFrom(d: string, by: readonly Figure[]): boolean {
    const at = Date.parse(`${d.startsWith('-') ? `2028${d}` : d}T00:00:00Z`)
    const days = by.flatMap(({ n, unit }) => (unit === 'week' ? [Number(n) * 7] : unit === 'month' || unit === 'year' ? [] : [Number(n)]))
    return [...this.dates].some((x) => { const gap = Math.abs(at - Date.parse(`${x.startsWith('-') ? `2028${x}` : x}T00:00:00Z`)) / DAY; return days.includes(gap) || gap === 1 })
  }
}

/** Counts, page numbers and years are not worth a question. A measure, a share, an amount or a price is. */
const matters = ({ n, unit }: Figure): boolean => {
  if (unit !== null) return !(['day', 'week', 'month', 'year'].includes(unit) && Number(n) <= 1) && Number(n) !== 0 && !(unit === '%' && Number(n) === 100)
  const v = Number(n)
  return n.includes('.') || (v >= 1000 && !(v >= 1900 && v <= 2100))
}

const close = (a: number, b: number): boolean => Number.isFinite(a) && a !== 0 && Math.abs(a - b) <= Math.max(Math.abs(b) * NEAR, b % 1 === 0 ? 0 : 0.0051)
/** Does it follow from two figures of the same line, or is it the sum of the ones above it? */
function workedOut(x: Figure, line: readonly Figure[], above: readonly Figure[]): boolean {
  const v = Number(x.n)
  const known = line.map((f) => Number(f.n)).slice(0, 30)
  for (const [i, a] of known.entries()) for (const [j, b] of known.entries()) {
    if (i === j) continue
    if ([a + b, a - b, a * b, a / b, (a * b) / 100, a * (1 + b / 100), a * (1 - b / 100), (a / b) * 100].some((r) => close(r, v))) return true
  }
  let sum = 0
  for (const [i, f] of [...above].reverse().entries()) {
    sum += Number(f.n)
    if (i > 0 && close(sum, v)) return true
  }
  return false
}

const cellsOf = (line: string): string[] | null => (/^\s*\|.*\|\s*$/.test(line) ? line.trim().slice(1, -1).split('|') : null)
/** Links and step names hold numbers that say nothing. */
const plain = (line: string): string => line.replace(/https?:\/\/\S+/g, ' ').replace(/\[p?\d+\]/g, ' ').replace(/\bt\d+[a-z]\d+\b/g, ' ').replace(/^\s*(?:\d{1,3}[.)]|[-*•]|#+)\s+/, '')
const shown = (f: Figure): string => `${f.n}${f.unit === null ? '' : f.unit === '%' ? '%' : ` ${f.unit}`}`

export interface Unsourced { value: string; line: string }

/** What an answer states without a source. `readAny`: something was read for this job, so its figures should come from there. */
export function unsourced(answer: string, read: ReadFigures, readAny: boolean): Unsourced[] {
  const found: Unsourced[] = []
  let known: Known | null = null
  /** Figures that stand above, known or worked out, by table column or for plain lines by unit. */
  const above = new Map<string, Figure[]>()
  for (const raw of answer.split('\n').flatMap((l) => (cellsOf(l) ? [l] : l.split(/(?<=[!?।])\s+|(?<=[^\d\s.]\.)\s+(?=\p{L}|\d)/u)))) {
    const line = plain(raw)
    const v = valuesIn(line)
    if (v.numbers.length + v.dates.length + v.times.length === 0) continue
    known ??= read.all
    const k = known
    const good: Figure[] = v.numbers.filter((f) => !matters(f) || k.number(f))
    const wants = readAny || RULE.test(line)
    const cells = cellsOf(line)
    const place = (f: Figure): string => {
      const at = cells?.findIndex((c) => valuesIn(c).numbers.some((x) => x.n === f.n)) ?? -1
      return at >= 0 ? `column ${at}` : `unit ${f.unit ?? ''}`
    }
    for (const f of v.numbers.filter((x) => !good.includes(x))) {
      if (workedOut(f, good, above.get(place(f)) ?? [])) good.push(f)
      else if (wants) found.push({ value: shown(f), line: line.trim() })
    }
    for (const f of good) above.set(place(f), [...(above.get(place(f)) ?? []), f])
    if (wants) for (const d of v.dates) if (!k.date(d) && !k.dateFrom(d, v.numbers)) found.push({ value: d.startsWith('-') ? d.slice(1) : d, line: line.trim() })
    if (readAny) for (const t of v.times) if (!k.time(t)) found.push({ value: t, line: line.trim() })
  }
  return found.filter((f, i) => found.findIndex((x) => x.value === f.value) === i)
}

export const unsourcedLine = (found: readonly Unsourced[]): string | null =>
  found.length === 0 ? null : `${NOWHERE}${found.slice(0, MOST_NAMED).map((f) => f.value).join('; ')}${found.length > MOST_NAMED ? ` and ${found.length - MOST_NAMED} more` : ''}.`
