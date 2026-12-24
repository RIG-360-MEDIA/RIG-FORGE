/**
 * What may stand in a register: words, figures, money, days, yes or no, links. Everything is brought into one form when it
 * goes in, so that the same tender is known again and money and days can be compared. What does not fit is said, never guessed.
 */
import { amountOf, indian } from './amounts'
import { noHidden } from './letters'

export const KINDS = ['text', 'number', 'money', 'date', 'yes/no', 'link'] as const
export type Kind = (typeof KINDS)[number]
export interface Column { name: string; kind: Kind; key: boolean }
export type Cell = string | number | boolean | null

export const MOST_LETTERS = 2000
/** Written into a cell to empty it. Nothing given leaves a cell as it is. */
export const EMPTY_IT = '(empty)'

const digits = (s: string): string => s.normalize('NFKC').replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x966))
const MONTHS: ReadonlyArray<readonly string[]> = [
  ['jan', 'जनवरी'], ['feb', 'फरवरी', 'फ़रवरी'], ['mar', 'मार्च'], ['apr', 'अप्रैल'], ['may', 'मई'], ['jun', 'जून'], ['jul', 'जुलाई'], ['aug', 'अगस्त'],
  ['sep', 'सितंबर', 'सितम्बर'], ['oct', 'अक्टूबर', 'अक्तूबर'], ['nov', 'नवंबर', 'नवम्बर'], ['dec', 'दिसंबर', 'दिसम्बर'],
].map((m) => m.map((x) => x.normalize('NFKC')))
const FULL = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const monthOf = (w: string): number => {
  const s = w.toLowerCase().replace(/\.$/, '')
  return MONTHS.findIndex((m, i) => m.includes(s) || s === 'sept' && i === 8 || (s.length >= 3 && FULL[i]!.startsWith(s))) + 1
}
const two = (n: number | string): string => String(n).padStart(2, '0')

/** "31-03-2027", "31 March 2027, 3 pm", "2027-03-31": as 2027-03-31, or 2027-03-31 15:00 when a time is given. Day before month, as in India. */
export function dayOf(text: string): string | null {
  const s = digits(noHidden(text)).replace(/\s+/g, ' ').trim()
  // A moment in world time is told as the time in India.
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:?\d\d)$/.test(s)) { const ms = Date.parse(s); return Number.isNaN(ms) ? null : new Date(ms + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ') }
  const year = (y: string): number => (y.length === 2 ? 2000 + Number(y) : Number(y))
  const forms: ReadonlyArray<readonly [RegExp, (m: RegExpExecArray) => [number, number, number]]> = [
    [/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/, (m) => [Number(m[1]), Number(m[2]), Number(m[3])]],
    [/^(\d{1,2}) ?[-/. ] ?(\d{1,2}) ?[-/. ] ?(\d{4}|\d{2})(?![\d:])/, (m) => [year(m[3]!), Number(m[2]), Number(m[1])]],
    [/^(\d{1,2})(?:st|nd|rd|th)?[ ,./-]*([\p{L}\p{M}]+\.?)[ ,./-]*(\d{4}|\d{2})(?![\d:])/iu, (m) => [year(m[3]!), monthOf(m[2]!), Number(m[1])]],
    [/^([\p{L}\p{M}]+\.?) (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})(?!\d)/iu, (m) => [Number(m[3]), monthOf(m[1]!), Number(m[2])]],
  ]
  for (const [form, parts] of forms) {
    const m = form.exec(s)
    if (!m) continue
    const [y, mo, d] = parts(m)
    if (mo < 1 || mo > 12 || d < 1 || y < 1900 || y > 2200 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return null
    const time = timeOf(s.slice(m[0].length))
    return time === null ? null : `${y}-${two(mo)}-${two(d)}${time && ` ${time}`}`
  }
  return null
}
/** What follows a day: nothing (''), a time, or something that is no time (null). */
function timeOf(rest: string): string | null {
  const s = rest.replace(/^[\s,T]+/, '').replace(/^(?:at|by|up ?to|till)\s+/i, '').trim()
  if (s === '') return ''
  const m = /^(\d{1,2})(?:[:.](\d{2})(?:[:.]\d{2})?)?\s*(am|pm|a\.m\.|p\.m\.|hrs?\.?|hours|बजे)?(?: ist)?$/i.exec(s)
  if (!m || (m[2] === undefined && !m[3])) return null
  const half = /^([ap])/i.exec(m[3] ?? '')?.[1]?.toLowerCase()
  const [h, min] = [Number(m[1]), Number(m[2] ?? 0)]
  if (min > 59 || h > 23 || (half && (h < 1 || h > 12))) return null
  return `${two(half === 'p' ? (h % 12) + 12 : half === 'a' ? h % 12 : h)}:${two(min)}`
}

const YES = ['yes', 'y', 'true', '1', 'haan', 'han', 'हाँ', 'हां', 'जी हाँ'].map((x) => x.normalize('NFKC'))
const NO = ['no', 'n', 'false', '0', 'nahi', 'nahin', 'नहीं', 'नही', 'ना'].map((x) => x.normalize('NFKC'))
const NOTHING = /^(?:nil|zero|शून्य|-0-)$/iu

export type Read = { ok: true; value: Cell } | { ok: false; why: string }
const good = (value: Cell): Read => ({ ok: true, value })
const bad = (why: string): Read => ({ ok: false, why })
const cut = (s: string): string => (s.length > 60 ? `${s.slice(0, 60)}…` : s)

/** One value for one column. */
export function readCell(kind: Kind, given: Cell): Read {
  if (given === null) return good(null)
  const s = noHidden(String(given).replaceAll('\u0000', '')).trim()
  if (s === '') return good(null)
  if (s.length > MOST_LETTERS) return bad(`has ${indian(s.length)} letters; at most ${indian(MOST_LETTERS)} fit in one cell`)
  switch (kind) {
    case 'text': return good(s)
    case 'number': case 'money': {
      const n = typeof given === 'number' ? given : NOTHING.test(s) ? 0 : amountOf(s)
      return typeof given === 'boolean' || n === null || !Number.isFinite(n) ? bad(`"${cut(s)}" is no ${kind === 'money' ? 'amount' : 'figure'}. Give a figure, or null when it is not known`) : good(n)
    }
    case 'date': { const d = typeof given === 'string' ? dayOf(s) : null; return d === null ? bad(`"${cut(s)}" is no date. Write it as dd-mm-yyyy, or null when it is not known`) : good(d) }
    case 'yes/no': {
      if (typeof given === 'boolean') return good(given)
      const w = s.normalize('NFKC').toLowerCase()
      return YES.includes(w) ? good(true) : NO.includes(w) ? good(false) : bad(`"${cut(s)}" is not yes or no`)
    }
    case 'link': return /^https?:\/\/[^\s<>"]+$/i.test(s) ? good(s) : bad(`"${cut(s)}" is no web address`)
  }
}

/** As people here read it: 2,50,000 and 31-03-2027. */
export function shown(kind: Kind, v: Cell): Cell {
  if (v === null) return null
  if (kind === 'money' && typeof v === 'number') return indian(v)
  if (kind === 'date' && typeof v === 'string') return v.replace(/^(\d{4})-(\d\d)-(\d\d)/, '$3-$2-$1')
  if (kind === 'yes/no') return v ? 'yes' : 'no'
  return v
}

/** Two spellings of one key are one key: no difference between big and small letters, spaces, kinds of dash, or Hindi and other digits. */
export const plainKey = (v: Cell): string => (v === null ? '' : digits(noHidden(String(v))).toLowerCase().replace(/[\u200b-\u200d\ufeff\u00ad\s]/g, '').replace(/[\p{Pd}\u2212]/gu, '-'))
export const keyOf = (columns: readonly Column[], cells: readonly Cell[]): string => JSON.stringify(columns.flatMap((c, k) => (c.key ? [plainKey(cells[k] ?? null)] : [])))
/** The key as it is written, for people. */
export const keyWords = (columns: readonly Column[], cells: readonly Cell[]): string => columns.flatMap((c, k) => (c.key && (cells[k] ?? null) !== null ? [String(shown(c.kind, cells[k]!))] : [])).join(', ').slice(0, 200)
/** A name of a register or a column, for comparing. */
export const plainName = (s: string): string => plainKey(s).replace(/[-_]/g, '')
