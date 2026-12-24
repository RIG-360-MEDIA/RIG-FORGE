import { recordOf, wordsOf } from './asked'

const HOW: Readonly<Record<string, string>> = {
  add: 'Add these rows. What is there already stays', change: 'Change rows that are there', both: 'Add new rows, change the ones that are there', close: 'Close these rows. They stay in the list', reopen: 'Open these rows again',
}
const KIND: Readonly<Record<string, string>> = { text: 'words', number: 'a number', money: 'money', date: 'a date', 'yes/no': 'yes or no', link: 'a web address' }
const FOR: Readonly<Record<string, string>> = { project: 'Everybody with the project', firm: 'Everybody in the firm' }
/** What an empty place in a row means. */
const NOT_NAMED: Readonly<Record<string, string>> = { add: 'Empty', change: 'Stays as it is', both: 'Not given', close: 'Stays as it is', reopen: 'Stays as it is' }

const texts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')

/** A row under the names of its columns. Null when it does not fit them: then everything is shown as it came. */
function rowOf(columns: readonly string[], row: unknown, how: string): Record<string, unknown> | null {
  if (!Array.isArray(row) || row.length !== columns.length) return null
  const empty = columns.filter((_, i) => row[i] === null || row[i] === '')
  const extra = NOT_NAMED[how] ?? 'Not given'
  if (empty.length > 0 && columns.includes(extra)) return null
  return { ...Object.fromEntries(columns.flatMap((c, i) => (empty.includes(c) ? [] : [[c, row[i]]]))), ...(empty.length > 0 ? { [extra]: empty.join(', ') } : {}) }
}
function columnOf(c: unknown): string | null {
  const { name, kind, key, ...more } = recordOf(c)
  if (typeof name !== 'string' || typeof kind !== 'string' || typeof key !== 'boolean' || Object.keys(more).length > 0) return null
  return `${name}: ${KIND[kind] ?? kind}${key ? '. A row is known by it' : ''}`
}
const fitting = <T,>(all: ReadonlyArray<T | null>): T[] | null => (all.every((x) => x !== null) ? (all as T[]) : null)

/**
 * The card of a list that others read too: each row under the names of its columns, and who will read it. Nothing a yes
 * covers is left out. `stand` and `step` are marks for the program; the name of the project stands in the notes.
 */
export function registerShown(action: string, details: unknown): Record<string, unknown> | null {
  if (typeof details !== 'object' || details === null) return null
  const { stand: _s, ...a } = details as Record<string, unknown>
  if (action === 'back') { const { register: _r, step: _p, name, rows, ...more } = a; return { List: name, 'Rows put back': rows, ...more } }
  if (action === 'share') {
    const { name, columns, for: whose, project, ...more } = a
    const all = Array.isArray(columns) ? fitting(columns.map(columnOf)) : null
    return all === null ? a : { List: name, 'Who can read it': FOR[wordsOf(whose)] ?? whose, Columns: all, ...(FOR[wordsOf(whose)] ? {} : { project }), ...more }
  }
  const { register, how, columns, rows, source, ...more } = a
  const named = texts(columns) && new Set(columns).size === columns.length && Array.isArray(rows) ? fitting(rows.map((r) => rowOf(columns, r, wordsOf(how)))) : null
  if (named === null) return a
  return { List: register, 'What happens': HOW[wordsOf(how)] ?? how, Rows: named, 'Where it is from': source, ...more }
}
