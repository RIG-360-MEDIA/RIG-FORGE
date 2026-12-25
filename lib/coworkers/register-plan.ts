/** What a set of rows would do to a register, worked out before anything is written: so it can be said on the card too. */
import { sha256Hex } from './canonical'
import { placeOf } from './register-find'
import { EMPTY_IT, keyOf, keyWords, plainName, readCell, shown, type Cell, type Column } from './register-values'
import { NotDoneError } from './tools'

export const HOW = ['add', 'change', 'both', 'close', 'reopen'] as const
/** add: only new keys. change: only keys that are there. both. close and reopen: keys that are there. */
export type How = (typeof HOW)[number]
export const MOST_AT_ONCE = 500
export interface PutAsk { how: How; columns: readonly string[]; rows: ReadonlyArray<readonly Cell[]>; source: string | null }
export interface Standing { id: string; no: number; keyHash: string; cells: Cell[]; state: 'open' | 'closed'; ver: number }
export interface Fresh { keyHash: string; cells: Cell[]; source: string | null }
export interface Update { row: Standing; cells: Cell[]; state: 'open' | 'closed'; kind: 'changed' | 'closed' | 'reopened'; source: string | null }
export interface Differs { key: string; column: string; there: Cell; given: Cell }
export interface Plan { fresh: Fresh[]; updates: Update[]; same: number; closedThere: string[]; differs: Differs[]; notThere: string[]; notTaken: Array<{ row: number; why: string }> }

interface Given { at: number; keyHash: string; key: string; cells: Cell[]; has: boolean[]; source: string | null }
const cutTo = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const MOST_SOURCE = 500
export const hashOf = (columns: readonly Column[], cells: readonly Cell[]): string => sha256Hex(keyOf(columns, cells))

/** The rows as they were given, each value in the form its column wants. What does not fit is named with its row. */
export function readRows(columns: readonly Column[], ask: PutAsk): { given: Given[]; notTaken: Plan['notTaken'] } {
  if (ask.rows.length > MOST_AT_ONCE) throw new NotDoneError(`at most ${MOST_AT_ONCE} rows in one call; these are ${ask.rows.length}. Send the rest in the next call`)
  // A column "source" says for each row where it comes from, unless the register has such a column itself.
  const places = ask.columns.map((c) => (plainName(c) === 'source' && !columns.some((x) => plainName(x.name) === 'source') ? -1 : placeOf(columns, c)))
  const twice = places.find((p, k) => places.indexOf(p) !== k)
  if (twice !== undefined) throw new NotDoneError(`the column "${twice < 0 ? 'source' : columns[twice]!.name}" is named twice`)
  const missing = columns.filter((c, k) => c.key && !places.includes(k))
  if (missing.length > 0) throw new NotDoneError(`the key is missing: every row needs ${missing.map((c) => `"${c.name}"`).join(' and ')}`)
  const given: Given[] = []
  const notTaken: Plan['notTaken'] = []
  ask.rows.forEach((row, i) => {
    const no = (why: string): void => { notTaken.push({ row: i + 1, why }) }
    if (row.length !== places.length) { no(`it has ${row.length} values for ${places.length} columns`); return }
    const cells: Cell[] = columns.map(() => null)
    const has = columns.map(() => false)
    let source = ask.source
    for (const [k, p] of places.entries()) {
      const v = row[k]!
      if (p < 0) { source = v === null ? source : String(v); continue }
      const empties = typeof v === 'string' && v.trim().toLowerCase() === EMPTY_IT && !columns[p]!.key
      const r = readCell(columns[p]!.kind, empties ? null : v)
      if (!r.ok) { no(`${columns[p]!.name}: ${r.why}`); return }
      cells[p] = r.value
      has[p] = empties || r.value !== null
    }
    if (columns.every((c, k) => !c.key || cells[k] === null)) { no('its key is empty'); return }
    given.push({ at: i + 1, keyHash: hashOf(columns, cells), key: keyWords(columns, cells), cells, has, source: source === null || source.trim() === '' ? null : cutTo(source.replaceAll('\u0000', '').trim(), MOST_SOURCE) })
  })
  return { given, notTaken }
}

/** `there`: the rows of the register that have one of these keys. */
export function planOf(columns: readonly Column[], ask: PutAsk, read: ReturnType<typeof readRows>, there: readonly Standing[]): Plan {
  const byKey = new Map(there.map((r) => [r.keyHash, r]))
  const plan: Plan = { fresh: [], updates: [], same: 0, closedThere: [], differs: [], notThere: [], notTaken: [...read.notTaken] }
  const seen = new Map<string, Given>()
  for (const g of read.given) {
    const first = seen.get(g.keyHash)
    if (first) {
      if (first.cells.every((c, k) => columns[k]!.key || c === g.cells[k])) plan.same += 1
      else plan.notTaken.push({ row: g.at, why: `${g.key} stands twice in this call, with other values; row ${first.at} was used` })
      continue
    }
    seen.set(g.keyHash, g)
    const row = byKey.get(g.keyHash)
    if (!row) {
      if (ask.how === 'add' || ask.how === 'both') plan.fresh.push({ keyHash: g.keyHash, cells: g.cells, source: g.source })
      else plan.notThere.push(g.key)
      continue
    }
    // The key stays as it was written first: another spelling of it is no change.
    const diff = columns.flatMap((c, k) => (g.has[k] && !c.key && g.cells[k] !== (row.cells[k] ?? null) ? [k] : []))
    if (ask.how === 'add') {
      if (row.state === 'closed') plan.closedThere.push(g.key)
      plan.same += 1
      plan.differs.push(...diff.map((k) => ({ key: g.key, column: columns[k]!.name, there: shown(columns[k]!.kind, row.cells[k] ?? null), given: shown(columns[k]!.kind, g.cells[k]!) })))
      continue
    }
    const state = ask.how === 'close' ? 'closed' : ask.how === 'reopen' ? 'open' : row.state
    if (diff.length === 0 && state === row.state) { plan.same += 1; continue }
    if (state === 'closed' && ask.how !== 'close') plan.closedThere.push(g.key)
    plan.updates.push({ row, cells: columns.map((_, k) => (diff.includes(k) ? g.cells[k]! : row.cells[k] ?? null)), state, kind: state === row.state ? 'changed' : state === 'closed' ? 'closed' : 'reopened', source: g.source })
  }
  return plan
}
