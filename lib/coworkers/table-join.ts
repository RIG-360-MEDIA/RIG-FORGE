/** Two tables side by side by what names a row, and columns worked out from others (B6). Nothing is guessed: what has no partner, or more than one, is listed. */
import { exactLess, exactSum, exactTimes, rounded } from './exact'
import { plainWords } from './quotes'
import { figure, isTotalRow } from './table-check'
import type { Table, TableRow, Value } from './table-parts'
import { col, word } from './table-work'

const total = (r: TableRow): boolean => isTotalRow(r.cells)
/** 101 and "101", or "Steel  Rod" and "steel rod", name the same. */
const keyPart = (v: Value | undefined): string => { const n = figure(v ?? null); return n !== null ? String(n) : plainWords(word(v)) }
const keyOf = (r: TableRow, ks: readonly number[]): string => { const p = ks.map((k) => keyPart(r.cells[k])); return p.every((x) => x === '') ? '' : p.join(' | ') }
const nameOf = (r: TableRow, ks: readonly number[]): string => ks.map((k) => word(r.cells[k])).join(' | ').slice(0, 200) || '(empty)'
/** Without spaces and signs: "12 mm bar" and "12mm-bar". Only told as a hint, never joined by it. */
const bare = (s: string): string => s.replace(/[^\p{L}\p{M}\p{N}]/gu, '')

export interface Lone { row: number; key: string; /** Something in the other table that looks nearly the same. */ near?: string }
export interface Joined { table: Table; matched: number; leftAlone: Lone[]; rightAlone: Lone[]; manyRight: Array<{ key: string; rows: number[] }>; usedTwice: Array<{ key: string; times: number }> }

export function joined(a: Table, b: Table, on: ReadonlyArray<{ left: string; right: string }>, bring: readonly string[], onlyMatched: boolean): Joined {
  const [ka, kb] = [on.map((o) => col(a, o.left)), on.map((o) => col(b, o.right))]
  const take = bring.length > 0 ? bring.map((c) => col(b, c)) : b.columns.map((_, k) => k).filter((k) => !kb.includes(k))
  const [left, right] = [a.rows.filter((r) => !total(r)), b.rows.filter((r) => !total(r))]
  const known = new Map<string, TableRow[]>()
  for (const r of right) { const k = keyOf(r, kb); if (k !== '') known.set(k, [...(known.get(k) ?? []), r]) }
  const brought = (r: TableRow): Value[] => take.map((k) => r.cells[k] ?? null)
  const many = new Map<string, number[]>()
  const met = new Map<string, number>()
  const alone: TableRow[] = []
  const rows: Value[][] = []
  for (const r of left) {
    const key = keyOf(r, ka)
    const found = known.get(key) ?? []
    // Two partners that say the same are one. Two that differ: which is right, only a person knows.
    const differ = found.length > 1 && new Set(found.map((x) => JSON.stringify(brought(x)))).size > 1
    if (found.length > 0) met.set(key, (met.get(key) ?? 0) + 1)
    if (differ) many.set(key, found.map((x) => x.at))
    if (found.length === 0) alone.push(r)
    if (found.length === 0 || differ) { if (!onlyMatched) rows.push([...a.columns.map((_, k) => r.cells[k] ?? null), ...take.map(() => null)]); continue }
    rows.push([...a.columns.map((_, k) => r.cells[k] ?? null), ...brought(found[0]!)])
  }
  const names = [...a.columns]
  for (const k of take) { const n = b.columns[k]!; const taken = new Set(names.map((x) => plainWords(x))); let name = n; for (let i = 2; taken.has(plainWords(name)); i++) name = `${n} (${i})`; names.push(name) }
  const freeLeft = new Map(alone.map((r) => [bare(keyOf(r, ka)), nameOf(r, ka)]))
  const restRight = right.filter((r) => !met.has(keyOf(r, kb)))
  const freeRight = new Map(restRight.map((r) => [bare(keyOf(r, kb)), nameOf(r, kb)]))
  const lone = (r: TableRow, ks: readonly number[], other: ReadonlyMap<string, string>): Lone => { const k = bare(keyOf(r, ks)); const near = k === '' ? undefined : other.get(k); return { row: r.at, key: nameOf(r, ks), ...(near ? { near } : {}) } }
  const leftOut = [...a.rows.filter(total).map((r) => r.at), ...b.rows.filter(total).map((r) => r.at)].length
  return {
    table: { name: `${a.name} + ${b.name}`.slice(0, 200), columns: names, rows: rows.map((cells, i) => ({ at: i + 1, cells })), notes: leftOut > 0 ? ['Total rows of the files are left out.'] : [] },
    matched: left.length - alone.length - left.filter((r) => many.has(keyOf(r, ka))).length,
    leftAlone: alone.map((r) => lone(r, ka, freeRight)), rightAlone: restRight.map((r) => lone(r, kb, freeLeft)),
    manyRight: [...many].map(([key, at]) => ({ key, rows: at })),
    usedTwice: [...met].filter(([k, n]) => n > 1 && k !== '').map(([key, times]) => ({ key, times })),
  }
}

export type Way = 'times' | 'plus' | 'minus' | 'divided by' | 'percent of' | 'plus percent'
/** Exact where it can be; a division is rounded far behind the point. */
function out(a: number, way: Way, b: number): number | null {
  const over = (x: number, y: number): number | null => (y === 0 ? null : Number((x / y).toPrecision(14)))
  switch (way) {
    case 'times': return exactTimes(a, b)
    case 'plus': return exactSum([a, b])
    case 'minus': return exactLess(a, b)
    case 'divided by': return over(a, b)
    case 'percent of': return over(exactTimes(a, 100), b)
    case 'plus percent': return exactSum([a, exactTimes(exactTimes(a, b), 0.01)])
  }
}
export interface WorkedOut { table: Table; filled: number; left: Array<{ row: number; why: string }> }
export function withColumn(t: Table, name: string, first: string | number, way: Way, second: string | number, places: number | null): WorkedOut {
  const [a, b] = [typeof first === 'number' ? null : col(t, first), typeof second === 'number' ? null : col(t, second)]
  const left: WorkedOut['left'] = []
  const value = (r: TableRow, k: number | null, own: string | number): number | null => (k === null ? own as number : figure(r.cells[k] ?? null))
  const rows = t.rows.map((r) => {
    // A price for each times a sum of pieces says nothing: the total row gets no figure of its own here.
    if (total(r)) return { ...r, cells: [...t.columns.map((_, k) => r.cells[k] ?? null), null] }
    const [x, y] = [value(r, a, first), value(r, b, second)]
    const n = x === null || y === null ? null : out(x, way, y)
    if (n === null) left.push({ row: r.at, why: x === null || y === null ? `"${t.columns[(x === null ? a : b)!]}" holds ${word(r.cells[(x === null ? a : b)!]) === '' ? 'nothing' : `"${word(r.cells[(x === null ? a : b)!]).slice(0, 40)}"`}` : 'a division by 0' })
    return { ...r, cells: [...t.columns.map((_, k) => r.cells[k] ?? null), n === null || places === null ? n : rounded(n, places)] }
  })
  return { table: { name: t.name, columns: [...t.columns, name], rows, notes: [...t.notes, `"${name}" is worked out: ${first} ${way} ${second}.`] }, filled: rows.length - left.length - t.rows.filter(total).length, left }
}
