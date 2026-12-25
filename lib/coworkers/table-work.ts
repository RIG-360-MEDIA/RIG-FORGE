/** Work on whole tables, done by code: any number of rows, exact to the last paisa. A coworker only sees the outcome. */
import { indian } from './amounts'
import { exactLess, exactSum, exactTimes, rounded } from './exact'
import { plainWords } from './quotes'
import { figure, isTotalRow } from './table-check'
import { columnAt, type Table, type TableRow, type Value } from './table-parts'
import { unitOf } from './units'

export type Test = { column: string; is: 'equals' | 'not' | 'has' | 'more' | 'less' | 'empty' | 'filled'; value: string | number | null }
/** Asked for a column that is not there: the names that are there help to ask again. */
export class NoColumn extends Error { constructor(readonly want: string, readonly there: readonly string[]) { super('no-such-column') } }

export function col(t: Table, want: string): number {
  const k = columnAt(t.columns, want)
  if (k < 0) throw new NoColumn(want, t.columns)
  return k
}
const empty = (v: Value | undefined): boolean => v === null || v === undefined || v === ''
export const word = (v: Value | undefined): string => (empty(v) ? '' : String(v))
const total = (r: TableRow): boolean => isTotalRow(r.cells)

function fits(v: Value | undefined, is: Test['is'], want: Test['value']): boolean {
  if (is === 'empty') return empty(v)
  if (is === 'filled') return !empty(v)
  const [a, b] = [figure(v ?? null), typeof want === 'number' ? want : figure(want)]
  if (is === 'more') return a !== null && b !== null && a > b
  if (is === 'less') return a !== null && b !== null && a < b
  if (is === 'has') return plainWords(word(v)).includes(plainWords(word(want)))
  const same = a !== null && b !== null ? a === b : plainWords(word(v)) === plainWords(word(want))
  return is === 'equals' ? same : !same
}
export function matching(t: Table, where: readonly Test[]): TableRow[] {
  const tests = where.map((w) => ({ ...w, k: col(t, w.column) }))
  return t.rows.filter((r) => tests.every((w) => fits(r.cells[w.k], w.is, w.value)))
}
export function sorted(t: Table, rows: readonly TableRow[], by: { column: string; down: boolean } | null): TableRow[] {
  if (!by) return [...rows]
  const k = col(t, by.column)
  const way = by.down ? -1 : 1
  return [...rows].sort((x, y) => {
    const [a, b] = [figure(x.cells[k] ?? null), figure(y.cells[k] ?? null)]
    // Empty ones come last, whichever way it is sorted.
    if (empty(x.cells[k]) !== empty(y.cells[k])) return empty(x.cells[k]) ? 1 : -1
    return a !== null && b !== null ? (a - b) * way : word(x.cells[k]).localeCompare(word(y.cells[k])) * way
  })
}

/** One of the figures, and the row it stands in. */
export interface Edge { value: number; row: number }
export interface Summed { column: string; sum: number; shown: string; counted: number; average: number | null; least: Edge | null; most: Edge | null; /** Cells that hold something else than a figure. They are not in the sum. */ notFigures: Array<{ row: number; text: string }>; more?: number }
function sumOf(t: Table, rows: readonly TableRow[], k: number): Summed {
  const cells = rows.map((r) => ({ row: r.at, v: r.cells[k] ?? null, n: figure(r.cells[k] ?? null) }))
  const sum = exactSum(cells.flatMap((c) => (c.n === null ? [] : [c.n])))
  const odd = cells.filter((c) => c.n === null && !empty(c.v)).map((c) => ({ row: c.row, text: word(c.v).slice(0, 60) }))
  const figures = cells.flatMap((c) => (c.n === null ? [] : [{ value: c.n, row: c.row }]))
  const edge = (better: (a: number, b: number) => boolean): Edge | null => figures.reduce<Edge | null>((m, f) => (m === null || better(f.value, m.value) ? f : m), null)
  const average = figures.length === 0 ? null : rounded(sum / figures.length, Math.abs(sum / figures.length) < 1 ? 6 : 2)
  return { column: t.columns[k]!, sum, shown: indian(sum), counted: figures.length, average, least: edge((a, b) => a < b), most: edge((a, b) => a > b), notFigures: odd.slice(0, 10), ...(odd.length > 10 ? { more: odd.length - 10 } : {}) }
}
/** Total rows of the file are left out, or everything would be counted twice. */
export function addUp(t: Table, columns: readonly string[], where: readonly Test[], by: string | null): { rows: number; totalRowsLeftOut: number[]; sums: Summed[]; groups?: Array<{ group: string; rows: number; sums: Array<{ column: string; sum: number; shown: string; average: number | null; least: number | null; most: number | null }> }> } {
  const all = matching(t, where)
  const rows = all.filter((r) => !total(r))
  const ks = columns.map((c) => col(t, c))
  const out = { rows: rows.length, totalRowsLeftOut: all.filter(total).map((r) => r.at).slice(0, 20), sums: ks.map((k) => sumOf(t, rows, k)) }
  if (by === null) return out
  const g = col(t, by)
  const groups = new Map<string, { name: string; rows: TableRow[] }>()
  for (const r of rows) { const key = plainWords(word(r.cells[g])); const had = groups.get(key); if (had) had.rows.push(r); else groups.set(key, { name: word(r.cells[g]) || '(empty)', rows: [r] }) }
  return { ...out, groups: [...groups.values()].map((x) => ({ group: x.name, rows: x.rows.length, sums: ks.map((k) => { const s = sumOf(t, x.rows, k); return { column: s.column, sum: s.sum, shown: s.shown, average: s.average, least: s.least?.value ?? null, most: s.most?.value ?? null } }) })) }
}

export interface Changed { key: string; row: number; column: string; before: Value; after: Value; difference?: number }
export interface Compared { same: number; changed: Changed[]; added: Array<{ key: string; row: number }>; gone: Array<{ key: string; row: number }>; twice: string[]; sums: Array<{ column: string; before: string; after: string; difference: string }> }
/** Two versions of one list, row by row. Rows belong together when their key is the same; "Rs 4,500" and 4500 are the same figure. */
export function compared(a: Table, b: Table, key: readonly string[], columns: readonly string[]): Compared {
  const [ka, kb] = [key.map((k) => col(a, k)), key.map((k) => col(b, k))]
  const keyOf = (r: TableRow, ks: readonly number[]): string => ks.map((k) => plainWords(word(r.cells[k]))).join(' | ')
  const name = (r: TableRow, ks: readonly number[]): string => ks.map((k) => word(r.cells[k])).join(' | ').slice(0, 200)
  const shared = (columns.length > 0 ? columns : a.columns.filter((c) => columnAt(b.columns, c) >= 0)).map((c) => ({ name: a.columns[col(a, c)]!, x: col(a, c), y: col(b, c) })).filter((c) => !ka.includes(c.x))
  const waiting = new Map<string, TableRow[]>()
  const [left, right] = [a.rows.filter((r) => !total(r)), b.rows.filter((r) => !total(r))]
  for (const r of left) waiting.set(keyOf(r, ka), [...(waiting.get(keyOf(r, ka)) ?? []), r])
  const twice = [...waiting].filter(([, rows]) => rows.length > 1).map(([, rows]) => name(rows[0]!, ka))
  const out: Compared = { same: 0, changed: [], added: [], gone: [], twice, sums: [] }
  for (const r of right) {
    const mate = waiting.get(keyOf(r, kb))?.shift()
    if (!mate) { out.added.push({ key: name(r, kb), row: r.at }); continue }
    const diffs = shared.flatMap((c): Changed[] => {
      const [v, w] = [mate.cells[c.x] ?? null, r.cells[c.y] ?? null]
      if (fits(v, 'equals', w === true || w === false ? String(w) : w) || (empty(v) && empty(w))) return []
      const [m, n] = [figure(v), figure(w)]
      return [{ key: name(r, kb), row: r.at, column: c.name, before: v, after: w, ...(m !== null && n !== null ? { difference: exactLess(n, m) } : {}) }]
    })
    if (diffs.length === 0) out.same += 1
    out.changed.push(...diffs)
  }
  out.gone = [...waiting.values()].flat().sort((x, y) => x.at - y.at).map((r) => ({ key: name(r, ka), row: r.at }))
  out.sums = shared.flatMap((c) => {
    const [x, y] = [sumOf(a, left, c.x), sumOf(b, right, c.y)]
    return x.counted > left.length / 2 && y.counted > right.length / 2 ? [{ column: c.name, before: x.shown, after: y.shown, difference: indian(exactLess(y.sum, x.sum)) }] : []
  })
  return out
}

export interface Parts { quantity: string | null; rate: string | null; amount: string | null; unit: string | null; item: string | null }
/** What an engineer looks at in a bill: quantity times rate, units, empty rates, the same item twice with two rates, the total. */
export function looked(t: Table, p: Parts): { wrong: Array<{ row: number; what: string }>; units: Array<{ unit: string; written: string[]; rows: number }> } {
  const k = (name: string | null): number => (name === null ? -1 : col(t, name))
  const [q, r, a, u, i] = [k(p.quantity), k(p.rate), k(p.amount), k(p.unit), k(p.item)]
  const rows = t.rows.filter((x) => !total(x))
  const wrong: Array<{ row: number; what: string }> = []
  const say = (row: TableRow, what: string): void => { wrong.push({ row: row.at, what }) }
  const units = new Map<string, { written: Set<string>; rows: number }>()
  const items = new Map<string, Array<{ row: TableRow; unit: string; rate: number | null }>>()
  for (const x of rows) {
    const n = (c: number): number | null => (c < 0 ? null : figure(x.cells[c] ?? null))
    const [qty, rate, amount] = [n(q), n(r), n(a)]
    if (q >= 0 && r >= 0 && a >= 0) {
      // Amounts are often rounded to the rupee.
      if (qty !== null && rate !== null && amount !== null) { const right = exactTimes(qty, rate); if (Math.abs(exactLess(right, amount)) > 0.5 + 1e-9) say(x, `${indian(qty)} × ${indian(rate)} is ${indian(right)}, but the amount says ${indian(amount)}`) }
      else if (qty !== null && (rate === null || amount === null)) say(x, `there is a quantity but no ${rate === null ? 'rate' : 'amount'}${rate === null && word(x.cells[r]) ? `: it says "${word(x.cells[r]).slice(0, 40)}"` : ''}`)
      else if (rate !== null && qty === null) say(x, 'there is a rate but no quantity')
    }
    for (const [c, name] of [[qty, 'quantity'], [rate, 'rate'], [amount, 'amount']] as const) if (c !== null && c < 0) say(x, `the ${name} is below zero`)
    const written = u < 0 ? '' : word(x.cells[u]).trim()
    const unit = unitOf(written) ?? written.toLowerCase()
    if (written) { const had = units.get(unit) ?? { written: new Set<string>(), rows: 0 }; had.written.add(written); had.rows += 1; units.set(unit, had) } else if (u >= 0 && qty !== null) say(x, 'there is a quantity but no unit')
    const item = i < 0 ? '' : plainWords(word(x.cells[i]))
    if (item) items.set(item, [...(items.get(item) ?? []), { row: x, unit, rate }])
  }
  for (const same of items.values()) {
    const [first, ...rest] = same
    for (const x of rest) {
      if (first!.unit && x.unit && first!.unit !== x.unit) say(x.row, `the same item is in ${first!.unit} in row ${first!.row.at} and in ${x.unit} here`)
      else if (first!.rate !== null && x.rate !== null && first!.rate !== x.rate) say(x.row, `the same item has the rate ${indian(first!.rate)} in row ${first!.row.at} and ${indian(x.rate)} here`)
    }
  }
  if (a >= 0) {
    const last = t.rows.filter(total).map((x) => ({ x, n: figure(x.cells[a] ?? null) }))
    const sum = exactSum(rows.flatMap((x) => figure(x.cells[a] ?? null) ?? []))
    if (last.length === 1 && last[0]!.n !== null && Math.abs(exactLess(last[0]!.n, sum)) > 0.5 + 1e-9) say(last[0]!.x, `the total says ${indian(last[0]!.n)}, but the rows add up to ${indian(sum)}`)
    if (last.length === 0) wrong.push({ row: 0, what: `no row holds the total; the rows add up to ${indian(sum)}` })
  }
  return { wrong: wrong.sort((x, y) => x.row - y.row), units: [...units].map(([unit, x]) => ({ unit, written: [...x.written].slice(0, 6), rows: x.rows })) }
}

/** Several tables under one another, with one name for each column whatever each file calls it. */
export function stacked(tables: ReadonlyArray<{ table: Table; as: string }>, columns: ReadonlyArray<{ name: string; from: readonly string[] }>): Table {
  const notes: string[] = []
  const rows = tables.flatMap(({ table, as }) => {
    const ks = columns.map((c) => [c.name, ...c.from].map((n) => columnAt(table.columns, n)).find((k) => k >= 0) ?? -1)
    ks.forEach((k, i) => { if (k < 0) notes.push(`"${as}" has no column "${columns[i]!.name}". It has: ${table.columns.join(', ').slice(0, 300)}.`) })
    const out = table.rows.filter(total)
    if (out.length > 0) notes.push(`Left out of "${as}", because they are totals: row ${out.map((r) => r.at).slice(0, 10).join(', ')}.`)
    return table.rows.filter((r) => !total(r)).map((r) => [as, ...ks.map((k) => (k < 0 ? null : r.cells[k] ?? null))])
  })
  return { name: tables.map((t) => t.as).join(' + ').slice(0, 200), columns: ['From', ...columns.map((c) => c.name)], rows: rows.map((cells, i) => ({ at: i + 1, cells })), notes }
}
