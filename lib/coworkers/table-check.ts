/** What is wrong with a table, seen by plain counting: a total that is not the sum, a total that is missing, rows cut short, numbers left out. */
import { amountOf, indian } from './amounts'

export type Row = ReadonlyArray<string | number | boolean | null>

const TOTAL = /^\W*(?:(?:grand|sub|net|overall|gross|page|section)[ -]*)?(?:total|sum)\b|\btotal\b[^\p{L}\p{N}]*$|\btotal \(|^\s*(?:उप[ -]?)?(?:कुल|योग)(?![\p{L}\p{M}])/iu
const LESS = /^\W*(?:less|discount|deduct\w*|minus|rebate|छूट|कटौती)/iu
/** Rows under the sum: they have no number, quantity or rate of their own. */
const EXTRA = /\b(?:[cis]?gst|tax|vat|cess|round(?:ing|ed)?|contingenc\w*|add)\b|जीएसटी/iu
const AMOUNT = /\bamounts?\b|\bcost\b|\bvalue\b|\bfees?\b|राशि|मूल्य|शुल्क/iu
/** Columns that are not added up. */
const NOT_ADDED = /\brates?\b|\bprice\b|%|percent|\bper\b|\bunit\b|\bno\.?$|^#|^s(?:r|l)?\.? ?no|दर|\byear\b|\bdate\b|\bphone\b/iu

export const figure = (c: Row[number] | undefined): number | null => (typeof c === 'number' ? c : typeof c === 'string' ? amountOf(c) : null)
const empty = (c: Row[number] | undefined): boolean => c === null || c === undefined || (typeof c === 'string' && c.trim() === '')
const label = (r: Row): string => String(r.find((c) => typeof c === 'string' && c.trim() !== '' && amountOf(c) === null) ?? '')
export const isTotalRow = (r: Row): boolean => TOTAL.test(label(r))
const short = (s: string, most = 40): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > most ? `${t.slice(0, most)}…` : t }
const show = (r: Row, i: number): string => (label(r) ? `"${short(label(r))}"` : `row ${i + 1}`)

/** `rows[0]` holds the names of the columns. `where`: how the table is called in the message. */
export function tableFaults(rows: readonly Row[], where: string): string[] {
  const body = rows.slice(1)
  if (body.length === 0) return rows.length === 1 ? [`${where} has a heading row and nothing under it`] : []
  return [...totals(rows, where), ...holes(rows, where), ...jumps(body, where)]
}

function totals(rows: readonly Row[], where: string): string[] {
  const out: string[] = []
  const names = rows[0]!
  const cols = Math.max(...rows.map((r) => r.length))
  const sums = Array.from({ length: cols }, () => ({ all: 0, since: 0, subs: 0, last: 0, rows: 0, decimals: 0 }))
  let seen = false
  rows.slice(1).forEach((r, i) => {
    const total = isTotalRow(r)
    if (total && !r.some((c) => figure(c) !== null)) { out.push(`the row ${show(r, i + 1)} of ${where} holds no figure`); seen = true; return }
    r.forEach((c, k) => {
      const n = figure(c)
      if (n === null) return
      const s = sums[k]!
      s.decimals = Math.max(s.decimals, decimalsOf(n))
      if (!total) { const v = LESS.test(label(r)) ? -Math.abs(n) : n; s.all += v; s.since += v; s.rows += 1; return }
      // Each figure may have been rounded before it was written down.
      const slack = 0.51 * 10 ** -s.decimals * Math.max(1, s.rows)
      const ways = [s.all, s.since, s.since + s.last, s.subs, s.subs + s.since]
      if (s.rows >= 2 && !NOT_ADDED.test(String(names[k] ?? '')) && !ways.some((w) => Math.abs(w - n) <= slack)) out.push(`${show(r, i + 1)} of ${where} says ${indian(n)}${names[k] ? ` under "${short(String(names[k]))}"` : ''}, but the rows add up to ${indian(near(s.all))}`)
      s.subs += n
      s.last = n
      s.since = 0
    })
    seen ||= total
  })
  const money = names.findIndex((n, k) => AMOUNT.test(String(n ?? '')) && !NOT_ADDED.test(String(n ?? '')) && rows.slice(1).filter((r) => figure(r[k]) !== null).length >= 3)
  if (!seen && money >= 0) out.push(`${where} has figures under "${short(String(names[money]))}" but no row with the total`)
  return out
}
const near = (n: number): number => Number(n.toPrecision(12))
const decimalsOf = (n: number): number => Math.min(4, (String(n).split('.')[1] ?? '').length)

/** A cell left empty in a column that is filled everywhere else, and a last row that breaks off. */
function holes(rows: readonly Row[], where: string): string[] {
  const body = rows.slice(1).map((r, i) => ({ r, i: i + 1 })).filter(({ r }) => !isTotalRow(r) && !EXTRA.test(label(r)) && !LESS.test(label(r)) && r.some((c) => !empty(c)))
  if (body.length < 3) return []
  const cols = rows[0]!.length
  const last = body.at(-1)!
  const filled = (r: Row): number => Array.from({ length: cols }, (_, k) => k).filter((k) => !empty(r[k])).length
  if (cols >= 2 && last.r === rows.at(-1) && filled(last.r) === 1 && body.slice(0, -1).filter((x) => filled(x.r) >= 2).length >= 2) return [`${where} breaks off: its last row holds only ${show(last.r, last.i)}`]
  // A row with one cell is a heading between the rows.
  const whole = body.filter(({ r }) => filled(r) > 1)
  const out = Array.from({ length: cols }, (_, k) => k).flatMap((k) => {
    const gaps = whole.filter(({ r }) => empty(r[k]))
    return gaps.length > 0 && gaps.length <= whole.length * 0.25 && !empty(rows[0]![k]) ? gaps.slice(0, 3).map(({ r, i }) => `${where}: ${show(r, i)} has nothing under "${short(String(rows[0]![k]))}"`) : []
  })
  return out.slice(0, 5)
}

/** "1, 2, 3, 5" in the first column: a row was lost. */
function jumps(body: readonly Row[], where: string): string[] {
  const no = body.map((r) => figure(r[0])).filter((n): n is number => n !== null && Number.isInteger(n))
  if (no.length < 4 || no[0] !== 1 || no.length < body.length * 0.6) return []
  const at = no.findIndex((n, i) => i > 0 && n !== no[i - 1]! + 1 && n !== 1)
  return at > 0 && no[at]! > no[at - 1]! ? [`${where}: the numbers in the first column jump from ${no[at - 1]} to ${no[at]}`] : []
}
