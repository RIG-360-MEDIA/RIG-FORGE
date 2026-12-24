/** Looking through the rows of a register and adding them up, by code: exact, and with days and money compared as what they are. */
import { indian } from './amounts'
import { exactSum } from './exact'
import { plainWords } from './quotes'
import { NoColumn } from './table-work'
import { plainKey, plainName, readCell, shown, type Cell, type Column } from './register-values'
import { NotDoneError } from './tools'

export type RowState = 'open' | 'closed'
export interface LiveRow { id: string; no: number; cells: Cell[]; state: RowState; ver: number; source: string | null; byUserId: string; byCoworkerId: string | null; createdAt: Date; changedByUserId: string; changedByCoworkerId: string | null; changedSource: string | null; changedAt: Date }
export interface Test { column: string; is: 'equals' | 'not' | 'has' | 'more' | 'less' | 'empty' | 'filled'; value: string | number | null }

/** A column by its name. A part of the name is enough when only one column has it. */
export function placeOf(columns: readonly Column[], want: string): number {
  const w = plainName(want)
  const names = columns.map((c) => plainName(c.name))
  const same = names.indexOf(w)
  const near = same >= 0 || w === '' ? [] : names.flatMap((n, k) => (n.includes(w) ? [k] : []))
  const k = same >= 0 ? same : near.length === 1 ? near[0]! : -1
  if (k < 0) throw new NoColumn(want, columns.map((c) => c.name))
  return k
}

type Match = (v: Cell) => boolean
function matchOf(c: Column, t: Test): Match {
  if (t.is === 'empty') return (v) => v === null
  if (t.is === 'filled') return (v) => v !== null
  if (t.value === null || String(t.value).trim() === '') throw new NotDoneError(`say what "${c.name}" is compared with, or use empty or filled`)
  if (t.is === 'has') { const [w, k] = [plainWords(String(t.value)), plainKey(t.value)]; return (v) => { const s = String(shown(c.kind, v) ?? ''); return plainWords(s).includes(w) || plainKey(s).includes(k) } }
  const want = readCell(c.kind, t.value)
  if (!want.ok) throw new NotDoneError(`${c.name}: ${want.why}`)
  // A day without a time stands for the whole day.
  const day = c.kind === 'date' && !String(want.value).includes(' ')
  const at = (v: Cell): Cell => (day && typeof v === 'string' ? v.slice(0, 10) : v)
  if (t.is === 'more' || t.is === 'less') {
    if (!['number', 'money', 'date'].includes(c.kind)) throw new NotDoneError(`"${c.name}" holds words, so more and less do not work there`)
    return (v) => v !== null && (t.is === 'more' ? at(v)! > want.value! : at(v)! < want.value!)
  }
  const same: Match = c.kind === 'text' || c.kind === 'link' ? (v) => plainKey(v) === plainKey(want.value) : (v) => at(v) === want.value
  return t.is === 'equals' ? same : (v) => !same(v)
}
export function matching(columns: readonly Column[], rows: readonly LiveRow[], where: readonly Test[]): LiveRow[] {
  const tests = where.map((t) => { const k = placeOf(columns, t.column); return { k, fits: matchOf(columns[k]!, t) } })
  return rows.filter((r) => tests.every((t) => t.fits(r.cells[t.k] ?? null)))
}

const words = new Intl.Collator('en-IN', { numeric: true, sensitivity: 'base' })
/** Empty cells come last, whichever way it is sorted. */
export function sorted(columns: readonly Column[], rows: readonly LiveRow[], by: { column: string; down: boolean } | null): LiveRow[] {
  if (!by) return [...rows]
  const k = placeOf(columns, by.column)
  const way = by.down ? -1 : 1
  return [...rows].sort((x, y) => {
    const [a, b] = [x.cells[k] ?? null, y.cells[k] ?? null]
    if (a === null || b === null) return a === b ? x.no - y.no : a === null ? 1 : -1
    return (typeof a === 'string' && typeof b === 'string' && columns[k]!.kind !== 'date' ? words.compare(a, b) : a < b ? -1 : a > b ? 1 : 0) * way || x.no - y.no
  })
}

export interface Sum { column: string; sum: number; shown: string; counted: number; empty: number }
export interface Counted { rows: number; sums: Sum[]; groups?: Array<{ group: string; rows: number; sums: Sum[] }>; groupsInAll?: number }
const MOST_GROUPS = 60
/** How many rows, and the sums of columns. A day counts by its month. */
export function counted(columns: readonly Column[], rows: readonly LiveRow[], add: readonly string[], by: string | null): Counted {
  const ks = [...new Set(add.map((a) => placeOf(columns, a)))]
  for (const k of ks) if (columns[k]!.kind !== 'number' && columns[k]!.kind !== 'money') throw new NotDoneError(`"${columns[k]!.name}" holds no figures, so it cannot be added up. To count rows, leave columns empty`)
  const sums = (some: readonly LiveRow[]): Sum[] => ks.map((k) => {
    const all = some.flatMap((r) => { const v = r.cells[k] ?? null; return typeof v === 'number' ? [v] : [] })
    const sum = exactSum(all)
    return { column: columns[k]!.name, sum, shown: indian(sum), counted: all.length, empty: some.length - all.length }
  })
  const out = { rows: rows.length, sums: sums(rows) }
  if (by === null) return out
  const g = placeOf(columns, by)
  const nameOf = (v: Cell): string => (v === null ? '(empty)' : columns[g]!.kind === 'date' ? String(v).replace(/^(\d{4})-(\d\d).*$/, '$2-$1') : String(shown(columns[g]!.kind, v)))
  const groups = new Map<string, { name: string; rows: LiveRow[] }>()
  for (const r of rows) { const name = nameOf(r.cells[g] ?? null); const had = groups.get(plainKey(name)); if (had) had.rows.push(r); else groups.set(plainKey(name), { name, rows: [r] }) }
  const all = [...groups.values()].sort((a, b) => b.rows.length - a.rows.length || words.compare(a.name, b.name))
  return { ...out, groups: all.slice(0, MOST_GROUPS).map((x) => ({ group: x.name, rows: x.rows.length, sums: sums(x.rows) })), ...(all.length > MOST_GROUPS ? { groupsInAll: all.length } : {}) }
}
