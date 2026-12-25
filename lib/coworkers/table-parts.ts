/** Turns what the box takes out of a file into a table: which row holds the names of the columns, what each formula gives, where each row stood. */
import { amountOf } from './amounts'
import { plainWords } from './quotes'
import { Book, columnName, Fault, type Cell } from './sheet-math'

export type Value = string | number | boolean | null
export type RawCell = Value | { formula: string; value?: Value }
export interface RawTable { name: string; rows: RawCell[][]; hidden?: boolean; more?: boolean }
/** `at`: the row in the sheet or table it came from, from 1. */
export interface TableRow { at: number; cells: Value[] }
export interface Table { name: string; columns: string[]; rows: TableRow[]; notes: string[] }

const empty = (c: Value | undefined): boolean => c === null || c === undefined || (typeof c === 'string' && c.trim() === '')
const words = (c: Value | undefined): boolean => typeof c === 'string' && c.trim() !== '' && amountOf(c) === null

/** The answers stored in the file count. Only where none is stored is the formula worked out here. */
export function worked(tables: readonly RawTable[]): Array<{ name: string; rows: Value[][]; open: number }> {
  const plain = (c: RawCell): c is Value => typeof c !== 'object' || c === null
  const book = new Book(tables.map((t) => ({ name: t.name, rows: t.rows.map((r) => r.map((c): Cell => (plain(c) ? c : c.value !== undefined ? c.value : { formula: c.formula }))) })))
  return tables.map((t) => {
    let open = 0
    const rows = t.rows.map((r, i) => r.map((c, k): Value => {
      if (plain(c)) return c
      if (c.value !== undefined) return c.value
      const v = book.value(t.name, i, k)
      if (v instanceof Fault) { open += 1; return null }
      return v
    }))
    return { name: t.name, rows, open }
  })
}

/** Titles, dates and addresses often stand above the names of the columns. */
export function headAt(rows: ReadonlyArray<readonly Value[]>): number {
  const top = rows.slice(0, 40)
  const named = top.map((r) => r.filter(words).length)
  const most = Math.max(0, ...named)
  if (most < 2) return -1
  return named.findIndex((n, i) => n >= 2 && n >= most * 0.6 && top.slice(i + 1, i + 6).some((r) => r.filter((c) => !empty(c)).length >= 2))
}

export function shaped(t: { name: string; rows: Value[][]; open: number }, more = false): Table | null {
  const head = headAt(t.rows)
  const body = t.rows.map((cells, i) => ({ at: i + 1, cells })).slice(head + 1).filter((r) => r.cells.some((c) => !empty(c)))
  if (body.length === 0) return null
  const width = Math.max(t.rows[head]?.length ?? 0, ...body.map((r) => r.cells.length))
  const used = Array.from({ length: width }, (_, k) => k).filter((k) => !empty(t.rows[head]?.[k]) || body.some((r) => !empty(r.cells[k])))
  const seen = new Map<string, number>()
  const columns = used.map((k) => {
    const name = String(t.rows[head]?.[k] ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || `column ${columnName(k)}`
    const n = (seen.get(name.toLowerCase()) ?? 0) + 1
    seen.set(name.toLowerCase(), n)
    return n > 1 ? `${name} (${n})` : name
  })
  const rows = body.map((r) => ({ at: r.at, cells: used.map((k) => { const c = r.cells[k] ?? null; return typeof c === 'string' ? c.trim() || null : c }) }))
  return { name: t.name, columns, rows, notes: [...(head < 0 ? ['No row with the names of the columns was found.'] : []), ...(t.open > 0 ? [`${t.open} formulas could not be worked out here; those cells are empty.`] : []), ...(more ? ['Only the first 20,000 rows were read.'] : [])] }
}

/** A column by its name, as people write it. -1 when it is not there or two fit. */
export function columnAt(columns: readonly string[], want: string): number {
  const w = plainWords(want)
  const names = columns.map(plainWords)
  const same = names.indexOf(w)
  if (same >= 0) return same
  const near = names.flatMap((n, i) => (w !== '' && (n.startsWith(w) || n.includes(` ${w}`)) ? [i] : []))
  return near.length === 1 ? near[0]! : -1
}
