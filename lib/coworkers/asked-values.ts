/**
 * Values one coworker wants back from another, each with what it must be: "price: number", "last date: date", "result: one
 * of won, lost", "bidders: table of name, amount (number)". Asking only for a name let "see page 4" pass as a price. The
 * kind stands behind the name, so a list of names is still a good list.
 */
import { z } from 'zod'

import { valuesIn } from './values'

type OneKind = 'text' | 'number' | 'date' | 'yes/no'
export type ValueKind = OneKind | 'choice' | 'table'
export interface Column { name: string; kind: OneKind }
export interface AskedValue { name: string; kind: ValueKind; /** For a choice. */ oneOf?: string[]; /** For a table. */ columns?: Column[] }
/** What the last call may hold for a value: words, or the rows of a table. */
export const MOST_ROWS = 200
const MOST_CELL = 500

const KINDS = 'text|number|date|yes/no'
const NAME = '[\\p{L}\\p{M}\\p{N} _-]{1,40}'
const CHOICE = '[\\p{L}\\p{M}\\p{N} _/%+-]{1,40}'
const COLUMN = `${NAME}(?:\\((?:${KINDS})\\)\\s*)?`
export const ASKED_VALUE = z.string().trim().max(400).regex(new RegExp(`^${NAME}(?::\\s*(?:${KINDS}|one of ${CHOICE}(?:,${CHOICE}){1,11}|table of ${COLUMN}(?:,${COLUMN}){0,7}))?$`, 'u'))

export function askedValue(line: string): AskedValue {
  const at = line.indexOf(':')
  if (at < 0) return { name: line.trim(), kind: 'text' }
  const [name, kind] = [line.slice(0, at).trim(), line.slice(at + 1).trim()]
  const parts = (): string[] => [...new Set(kind.replace(/^(?:one|table) of /, '').split(',').map((p) => p.trim()).filter(Boolean))]
  if (kind.startsWith('one of ')) return { name, kind: 'choice', oneOf: parts() }
  if (!kind.startsWith('table of ')) return { name, kind: kind as OneKind }
  return { name, kind: 'table', columns: parts().map((p) => { const [, own, is] = /^(.*?)\s*(?:\(([^)]*)\))?$/.exec(p)!; return { name: own!, kind: (is ?? 'text') as OneKind } }) }
}

/** One line for each name. Asked for twice, the one that says more counts. */
export function askedOnce(lines: readonly string[]): string[] {
  const by = new Map<string, string>()
  for (const l of lines) { const { name, kind } = askedValue(l); if (!by.has(name) || kind !== 'text') by.set(name, kind === 'text' ? name : `${name}: ${l.slice(l.indexOf(':') + 1).trim()}`) }
  return [...by.values()]
}

/** "Not found" is an honest answer to any of them. */
export const NOTHING_FOUND = /^(?:not found|unknown|none|n\/?a|-+|नहीं मिला)\.?$/i

/** An answer to "how much" that is no figure. "EMD: exempted for small firms" is what the paper says, not something missing. */
const NO_FIGURE = /^(?:nil|zero|exempt(?:ed|ion)?|waived|free|no (?:charge|fee|cost)|not (?:applicable|required|needed|payable)|शून्य|निःशुल्क|निशुल्क|मुफ़्त|मुफ्त|माफ़|माफ|छूट|लागू नहीं)(?![\p{L}\p{M}\p{N}])/iu

const MUST_BE: Readonly<Record<Exclude<OneKind, 'text'>, string>> = {
  number: 'one figure, written first, such as 1250000, 12.5 lakh or 30 days (or nil, exempted, free, when that is what the paper says)',
  date: 'one full date with its year, such as 15 January 2027',
  'yes/no': 'yes or no as its first word',
}
export function mustBe(a: Omit<AskedValue, 'name'>): string | null {
  if (a.kind === 'choice') return `one of these words: ${a.oneOf!.join(', ')}`
  if (a.kind === 'table') return `a list of rows, each with ${a.columns!.map((c) => c.name).join(', ')}`
  return a.kind === 'text' ? null : MUST_BE[a.kind]
}
/** How the last call takes it. */
export function valueSchema(a: AskedValue): Record<string, unknown> {
  const must = mustBe(a)
  const told = must ? { description: `It must be ${must}` } : {}
  if (a.kind !== 'table') return { type: 'string', maxLength: 2000, ...told }
  const cell = (c: Column): Record<string, unknown> => ({ type: 'string', maxLength: MOST_CELL, ...(c.kind === 'text' ? {} : { description: `It must be ${MUST_BE[c.kind]}` }) })
  return { type: 'array', maxItems: MOST_ROWS, ...told, items: { type: 'object', additionalProperties: false, required: a.columns!.map((c) => c.name), properties: Object.fromEntries(a.columns!.map((c) => [c.name, cell(c)])) } }
}

const plainCell = (x: unknown): string => (['string', 'number', 'boolean'].includes(typeof x) ? String(x).replace(/\s*[\n\r|]\s*/g, ' ').trim().slice(0, MOST_CELL) : '')
/** A value as it is kept: always words. A table is kept as lines, its columns first. */
export function keptValue(a: AskedValue, given: unknown): string {
  if (a.kind === 'yes/no' && typeof given === 'boolean') return given ? 'yes' : 'no'
  if (a.kind !== 'table' || !Array.isArray(given)) return ['string', 'number', 'boolean'].includes(typeof given) ? String(given).trim().slice(0, 2000) : ''
  const names = a.columns!.map((c) => c.name)
  const rows = given.slice(0, MOST_ROWS).filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null && !Array.isArray(r))
  return rows.length === 0 ? '' : [names, ...rows.map((r) => names.map((n) => plainCell(r[n])))].map((r) => r.join(' | ')).join('\n')
}

const FIGURE_FIRST = /^(?:(?:about|around|approx\.?|approximately|up to|minimum|maximum|~)\s*)?(?:(?:rs\.?|inr|₹|रु\.?|usd|eur|gbp|[$€£])\s*)?[-+\u2212]?\s*(?:\p{Nd}|\.\p{Nd})/iu
const YES_OR_NO = /^(?:yes|no|true|false|haan|nahin?|हाँ|हां|नहीं)(?![\p{L}\p{M}\p{N}])/iu
/** Longer than this it is a story, with the value somewhere in it. */
const SHORT = 60

function realDay(iso: string): boolean {
  const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso) ?? []
  if (!y) return false
  const at = new Date(Date.UTC(+y, +m! - 1, +d!))
  // A day that does not exist rolls over into the next month, so it comes back as another day.
  return at.getUTCDate() === +d!
}

const holds: Readonly<Record<OneKind, (v: string) => boolean>> = {
  text: () => true,
  number: (v) => { const in_ = valuesIn(v); return v.length <= SHORT && (NO_FIGURE.test(v) || (FIGURE_FIRST.test(v) && in_.numbers.length === 1 && in_.dates.length === 0)) },
  date: (v) => { const { dates } = valuesIn(v); return v.length <= SHORT && dates.length === 1 && realDay(dates[0]!) },
  'yes/no': (v) => YES_OR_NO.test(v),
}

/** What is wrong with the values that were given, in words for the one that gave them. A value that is not there at all is no matter of this. */
export function wrongKinds(asked: readonly string[], values: Readonly<Record<string, string>>): string[] {
  return asked.map(askedValue).flatMap((a) => {
    const v = values[a.name]?.trim()
    if (!v || NOTHING_FOUND.test(v)) return []
    const said = `${a.name}: "${v.replace(/\s+/g, ' ').slice(0, 80)}" is not ${mustBe(a)}`
    if (a.kind === 'choice') return a.oneOf!.some((o) => o.toLowerCase() === v.toLowerCase()) ? [] : [said]
    if (a.kind !== 'table') return holds[a.kind](v) ? [] : [said]
    const [head, ...rows] = v.split('\n').map((l) => l.split(' | '))
    return head!.join(' | ') !== a.columns!.map((c) => c.name).join(' | ') ? [said] : wrongCells(a.name, a.columns!, rows)
  })
}

/** The first few are enough to see what is wrong with all. */
const MOST_CELLS = 5
function wrongCells(name: string, columns: readonly Column[], rows: readonly string[][]): string[] {
  const wrong = rows.flatMap((r, i) => columns.flatMap((c, k) => {
    const v = r[k]?.trim() ?? ''
    if (v === '') return [`${name}, row ${i + 1}: ${c.name} is missing`]
    return NOTHING_FOUND.test(v) || holds[c.kind](v) ? [] : [`${name}, row ${i + 1}: ${c.name} "${v.slice(0, 80)}" is not ${mustBe(c)}`]
  }))
  return wrong.length > MOST_CELLS ? [...wrong.slice(0, MOST_CELLS), `${name}: ${wrong.length - MOST_CELLS} more like these`] : wrong
}

/** Which of the asked values did not come at all. */
export const notGiven = (asked: readonly string[], values: Readonly<Record<string, string>>): string[] => asked.map((l) => askedValue(l).name).filter((n) => !values[n]?.trim())
