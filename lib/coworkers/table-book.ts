/** Writes whole tables into an Excel file with live formulas, so whoever opens it can change a rate and see the new total. */
import { exactLess, exactTimes } from './exact'
import { columnName, type Cell, type Sheet } from './sheet-math'
import { figure, isTotalRow } from './table-check'
import type { Table, Value } from './table-parts'
import { col, NoColumn, word } from './table-work'

export interface SheetPlan { table: Table; name: string; columns: readonly string[]; amount: { quantity: string; rate: string; amount: string } | null; totals: readonly string[]; by: string | null }
/** The Indian way: 12,34,567.00. Excel knows no such style by itself, so it is spelled out. */
export const LAKH = '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00'
const quoted = (name: string): string => `'${name.replace(/'/g, "''")}'`

/** The sheets, which of their cells are money, and what a reader should know. */
export function bookOf(plans: readonly SheetPlan[]): { sheets: Sheet[]; styled: Set<string>; notes: string[] } {
  const notes: string[] = []
  const styled = new Set<string>()
  const sheets = plans.flatMap((p, n) => {
    const first = plans.slice(0, n).reduce((m, x) => m + (x.by ? 2 : 1), 0)
    return one(p, first, styled, notes)
  })
  return { sheets, styled, notes }
}
export const styleKey = (sheet: number, r: number, c: number): string => `${sheet} ${r} ${c}`

/** Quotes often give only quantity and rate. The amount then gets a column of its own at the end. */
function withAmount(p: SheetPlan): SheetPlan {
  const want = p.amount?.amount
  if (want === undefined) return p
  try { col(p.table, want); return p } catch (e) {
    if (!(e instanceof NoColumn)) throw e
    const table = { ...p.table, columns: [...p.table.columns, want], rows: p.table.rows.map((r) => ({ ...r, cells: [...p.table.columns.map((_, k) => r.cells[k] ?? null), null] })) }
    return { ...p, table, columns: p.columns.length > 0 && !p.columns.includes(want) ? [...p.columns, want] : p.columns }
  }
}

function one(asked: SheetPlan, at: number, styled: Set<string>, notes: string[]): Sheet[] {
  const p = withAmount(asked)
  const { table: t } = p
  const names = p.columns.length > 0 ? p.columns.map((c) => t.columns[col(t, c)]!) : [...t.columns]
  const ks = names.map((c) => col(t, c))
  const left = t.rows.filter((r) => isTotalRow(r.cells))
  const rows = t.rows.filter((r) => !isTotalRow(r.cells))
  if (left.length > 0 && p.totals.length > 0) notes.push(`"${p.name}": the old total rows were left out, and a new total was made with a formula.`)
  const place = (c: string): number => { const k = names.indexOf(t.columns[col(t, c)]!); return k }
  const [q, r, a] = p.amount ? [place(p.amount.quantity), place(p.amount.rate), place(p.amount.amount)] : [-1, -1, -1]
  const live = q >= 0 && r >= 0 && a >= 0
  if (p.amount && !live) notes.push(`"${p.name}": quantity, rate and amount must all be in the sheet, so the amounts stay as figures.`)
  // A column counts as figures when all that stands in it is one. "12A" in a list of flats keeps the others as words too.
  const figures = ks.map((k) => { const v = rows.map((x) => x.cells[k] ?? null).filter((x) => x !== null && x !== ''); return v.length > 0 && v.every((x) => figure(x) !== null && !/%\s*$/.test(word(x))) })
  const money = figures.map((is, c) => is && rows.some((x) => { const v = figure(x.cells[ks[c]!] ?? null); return v !== null && Math.abs(v) >= 1000 }))
  const cell = (v: Value, c: number): Cell => (figures[c] || p.totals.some((x) => place(x) === c) ? figure(v) ?? v : v)
  const odd: number[] = []
  const body = rows.map((x, i) => ks.map((k, c): Cell => {
    const v = cell(x.cells[k] ?? null, c)
    if (money[c] || c === a) styled.add(styleKey(at, i + 1, c))
    if (!live || c !== a) return v
    const [qty, rate] = [figure(x.cells[ks[q]!] ?? null), figure(x.cells[ks[r]!] ?? null)]
    if (qty === null || rate === null) return v
    // Where the paper says another amount than quantity times rate, the paper's figure stays and is named.
    if (typeof v === 'number' && Math.abs(exactLess(exactTimes(qty, rate), v)) > 0.005) { odd.push(i + 2); return v }
    return { formula: `=${columnName(q)}${i + 2}*${columnName(r)}${i + 2}` }
  }))
  if (odd.length > 0) notes.push(`"${p.name}": in row ${odd.slice(0, 15).join(', ')}${odd.length > 15 ? ` and ${odd.length - 15} more` : ''} the amount is not quantity × rate. The figure of the paper was kept there.`)
  const end = rows.length + 1
  const sums = p.totals.map(place)
  if (sums.some((c) => c < 0)) notes.push(`"${p.name}": a column to be added up is not in the sheet.`)
  const label = names.findIndex((_, c) => !sums.includes(c))
  const last: Cell[] = names.map((_, c) => { if (sums.includes(c)) { styled.add(styleKey(at, end, c)); return { formula: `=SUM(${columnName(c)}2:${columnName(c)}${end})` } } return c === label ? 'Total' : null })
  const sheet: Sheet = { name: p.name, rows: [names, ...body, ...(sums.some((c) => c >= 0) ? [last] : [])] }
  return p.by === null ? [sheet] : [sheet, grouped(p, sheet, at + 1, place(p.by), sums.filter((c) => c >= 0), end, styled)]
}

/** One line for each group, added up by formulas that look at the first sheet. */
function grouped(p: SheetPlan, main: Sheet, at: number, by: number, sums: readonly number[], end: number, styled: Set<string>): Sheet {
  const seen = new Map<string, Cell>()
  for (const r of main.rows.slice(1, end)) { const v = r[by] ?? null; if (v !== null && !seen.has(String(v).toLowerCase())) seen.set(String(v).toLowerCase(), v) }
  const from = quoted(main.name)
  const range = (c: number): string => `${from}!$${columnName(c)}$2:$${columnName(c)}$${end}`
  const rows = [...seen.values()].map((v, i): Cell[] => [v, ...sums.map((c, k): Cell => { styled.add(styleKey(at, i + 1, k + 1)); return { formula: `=SUMIF(${range(by)},A${i + 2},${range(c)})` } })])
  const last: Cell[] = ['Total', ...sums.map((_, k): Cell => { styled.add(styleKey(at, rows.length + 1, k + 1)); return { formula: `=SUM(${columnName(k + 1)}2:${columnName(k + 1)}${rows.length + 1})` } })]
  return { name: `${p.name.slice(0, 22)} by ${String(main.rows[0]![by]).replace(/[:\\/?*[\]]/g, ' ')}`.slice(0, 31), rows: [[main.rows[0]![by] ?? '', ...sums.map((c) => main.rows[0]![c] ?? '')], ...rows, last] }
}
