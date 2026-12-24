/**
 * Values one coworker wants back from another, each with what it must be: "price: number", "last date: date". Asking only
 * for a name let "see page 4" pass as a price. The kind stands behind the name, so a list of names is still a good list.
 */
import { z } from 'zod'

import { valuesIn } from './values'

export type ValueKind = 'text' | 'number' | 'date' | 'yes/no'
export interface AskedValue { name: string; kind: ValueKind }

const KINDS = 'text|number|date|yes/no'
export const ASKED_VALUE = z.string().trim().regex(new RegExp(`^[\\p{L}\\p{M}\\p{N} _-]{1,40}(?::\\s*(?:${KINDS}))?$`, 'u'))

export function askedValue(line: string): AskedValue {
  const at = line.lastIndexOf(':')
  if (at < 0) return { name: line.trim(), kind: 'text' }
  return { name: line.slice(0, at).trim(), kind: line.slice(at + 1).trim() as ValueKind }
}

/** One line for each name. Asked for twice, the one that says more counts. */
export function askedOnce(lines: readonly string[]): string[] {
  const by = new Map<string, string>()
  for (const l of lines) { const { name, kind } = askedValue(l); if (!by.has(name) || kind !== 'text') by.set(name, kind === 'text' ? name : `${name}: ${kind}`) }
  return [...by.values()]
}

/** "Not found" is an honest answer to any of them. */
export const NOTHING_FOUND = /^(?:not found|unknown|none|n\/?a|-+|नहीं मिला)\.?$/i

const MUST_BE: Readonly<Record<Exclude<ValueKind, 'text'>, string>> = {
  number: 'one figure, written first, such as 1250000, 12.5 lakh or 30 days',
  date: 'one full date with its year, such as 15 January 2027',
  'yes/no': 'yes or no as its first word',
}
export const mustBe = (kind: ValueKind): string | null => (kind === 'text' ? null : MUST_BE[kind])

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

const holds: Readonly<Record<ValueKind, (v: string) => boolean>> = {
  text: () => true,
  number: (v) => { const in_ = valuesIn(v); return v.length <= SHORT && FIGURE_FIRST.test(v) && in_.numbers.length === 1 && in_.dates.length === 0 },
  date: (v) => { const { dates } = valuesIn(v); return v.length <= SHORT && dates.length === 1 && realDay(dates[0]!) },
  'yes/no': (v) => YES_OR_NO.test(v),
}

/** What is wrong with the values that were given, in words for the one that gave them. A value that is not there at all is no matter of this. */
export function wrongKinds(asked: readonly string[], values: Readonly<Record<string, string>>): string[] {
  return asked.map(askedValue).flatMap(({ name, kind }) => {
    const v = values[name]?.trim()
    if (!v || NOTHING_FOUND.test(v) || holds[kind](v)) return []
    return [`${name}: "${v.replace(/\s+/g, ' ').slice(0, 80)}" is not ${mustBe(kind)}`]
  })
}
