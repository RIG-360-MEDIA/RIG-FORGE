/**
 * A figure that stands on no page, such as "turnover rose by 18%", worked out from two that do. The program checks that
 * each of the two stands in its quote, that both count the same thing, and does the sum itself.
 */
import { z } from 'zod'

import { heldBy, plainWords, valuesIn } from './values'

export const HOWS = ['sum', 'difference', 'ratio', 'percent'] as const
const no = z.number().int().min(1).max(40)
export const sumArgs = z.strictObject({
  fact: z.string().trim().min(1).max(500).describe('The fact, as you will write it: "Turnover rose by 18%"'),
  how: z.enum(HOWS).describe('percent: by how much b is more or less than a. ratio: a divided by b'),
  a: no.describe('Number of the fact above that holds the first figure'), aValue: z.string().min(1).max(60).describe('The first figure with its unit, such as Rs 5 crore'),
  b: no.describe('Number of the fact that holds the second figure'), bValue: z.string().min(1).max(60),
})
export type SumAsked = z.infer<typeof sumArgs>
export interface Worked { ok: boolean; worked: string; why: string | null }

const MONEY: ReadonlyArray<readonly [string, RegExp]> = [['INR', /₹|(?<![a-z])(?:rs|inr|rupees?)(?![a-z])|रु|lakh|crore|लाख|करोड़/], ['USD', /\$|(?<![a-z])(?:usd|dollars?)(?![a-z])/], ['EUR', /€|(?<![a-z])(?:eur|euros?)(?![a-z])/]]
const moneyOf = (s: string): string | null => MONEY.find(([, re]) => re.test(plainWords(s)))?.[0] ?? null
const UP = /\b(?:rose|risen|rise|grew|grown|growth|increas|more|higher|up|gain)|बढ़|अधिक|ज़्यादा|ज्यादा|\b(?:badh|zyada)/i
const DOWN = /\b(?:fell|fallen|fall|decreas|declin|less|lower|down|drop|shrank|reduc)|घट|कम\b|गिर|\b(?:ghat|kam)\b/i

const fail = (why: string): Worked => ({ ok: false, worked: '', why })
interface Figure { n: number; unit: string | null; money: string | null }
function figure(value: string, quote: string): Figure | string {
  const v = valuesIn(value).numbers
  if (v.length !== 1) return `Give exactly one figure: "${value}".`
  if (!heldBy(value, quote)) return `"${value}" does not stand in the quote of its fact.`
  const there = valuesIn(quote).numbers.find((x) => x.n === v[0]!.n && x.unit !== null)
  return { n: Number(v[0]!.n), unit: v[0]!.unit ?? there?.unit ?? null, money: moneyOf(value) ?? (v[0]!.unit === null && !there ? moneyOf(quote) : null) }
}

const show = (n: number): string => String(Number(n.toPrecision(6)))
/** As exact as the fact is written: "18%" may stand for 17.6, "1.2 crore" for 1.18 crore. Never more than half of its last digit. */
function near(written: string, n: number): boolean {
  const part = written.split('.')[1] ?? ''
  const zeros = part === '' ? (/0+$/.exec(written)?.[0].length ?? 0) : 0
  const room = part !== '' ? 0.5 * 10 ** -part.length : Math.max(0.5, Math.min(0.5 * 10 ** zeros, Math.abs(n) * 0.01))
  return Math.abs(Number(written) - Math.abs(n)) <= room * (1 + 1e-9)
}

/** `quoteOf` gives the quote of a fact that passed, or null. */
export function workOut(s: SumAsked, quoteOf: (n: number) => string | null): Worked {
  const [qa, qb] = [quoteOf(s.a), quoteOf(s.b)]
  if (qa === null || qb === null) return fail(`Fact ${qa === null ? s.a : s.b} did not pass, so nothing can be worked out from it.`)
  const [a, b] = [figure(s.aValue, qa), figure(s.bValue, qb)]
  if (typeof a === 'string') return fail(a)
  if (typeof b === 'string') return fail(b)
  if (s.how !== 'ratio' && (a.unit !== b.unit || a.money !== b.money)) return fail(`The two figures do not count the same thing: "${s.aValue}" and "${s.bValue}".`)
  if ((s.how === 'ratio' && b.n === 0) || (s.how === 'percent' && a.n === 0)) return fail('This cannot be divided by nothing.')
  const n = s.how === 'sum' ? a.n + b.n : s.how === 'difference' ? b.n - a.n : s.how === 'ratio' ? a.n / b.n : ((b.n - a.n) / a.n) * 100
  const [x, y] = [show(a.n), show(b.n)]
  const worked = s.how === 'sum' ? `${x} + ${y} = ${show(n)}` : s.how === 'difference' ? `${y} - ${x} = ${show(n)}` : s.how === 'ratio' ? `${x} / ${y} = ${show(n)}` : `(${y} - ${x}) / ${x} x 100 = ${show(n)}%`
  const said = valuesIn(s.fact).numbers.filter((v) => (s.how === 'percent' ? v.unit === '%' : v.unit !== '%'))
  if (!said.some((v) => near(v.n, n))) return { ok: false, worked, why: 'The fact names another figure than this. Use this one.' }
  if (s.how !== 'ratio' && s.how !== 'sum' && n !== 0 && (n > 0 ? DOWN.test(s.fact) && !UP.test(s.fact) : UP.test(s.fact) && !DOWN.test(s.fact))) return { ok: false, worked, why: `It went ${n > 0 ? 'up' : 'down'}, not ${n > 0 ? 'down' : 'up'}.` }
  return { ok: true, worked, why: null }
}
