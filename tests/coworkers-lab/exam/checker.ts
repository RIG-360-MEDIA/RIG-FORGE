// The exam for a reader that looks once at finished work (rows J16 and PJ18). Finished documents, some sound and some with
// one planted fault. It passes only if it finds most planted faults, points at the right place, and leaves sound work alone:
// a reader that always finds something makes good work worse.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import type { ModelCaller, ModelRow } from '../../../lib/coworkers/model-door'
import { Chance, longDate, type Names } from './common'
import { MARKS } from './marks'
import { plusDays } from './place'
import { inWords, percent, shareOfJobs } from './stats'

/** The same shape as in lib/coworkers/fresh-look.ts, which comes from another branch. */
export interface Finished { said: readonly string[]; limits: readonly string[]; facts: ReadonlyArray<{ fact: string; quote: string }>; answer: string; files: ReadonlyArray<{ name: string; text: string }> }
export interface Fault { quote: string; why: string }
export type Checker = (f: Finished) => Promise<readonly Fault[] | null>
export const FAULTS = ['a part is missing', 'a limit is broken', 'a figure differs', 'a sum is wrong', 'the opposite is said', 'left unfinished'] as const
export type FaultKind = (typeof FAULTS)[number]
export interface CheckCase { id: string; work: Finished; fault: FaultKind | null; /** A quote is right when it holds one of these. */ places: string[] }

interface Draft { asks: string[]; limit: string; people: [string, string]; project: string; day: string; other: string; items: Array<{ what: string; rate: number; count: number }>; hindi: boolean }
const money = (n: number): string => n.toLocaleString('en-IN')
/** The parts of a finished paper, each a line of its own, so one can be changed and the rest stays sound. */
function parts(d: Draft): Record<'open' | 'visit' | 'who' | 'table' | 'sum' | 'state' | 'next', string> {
  const total = d.items.reduce((n, x) => n + x.rate * x.count, 0)
  const rows = d.items.map((x) => `${x.what}: ${x.count} x Rs ${money(x.rate)} = Rs ${money(x.count * x.rate)}`).join('\n')
  return d.hindi
    ? { open: `${d.project}: काम की रिपोर्ट`, visit: `साइट पर अगला दौरा ${d.day} को है।`, who: `${d.people[0]} दौरे में साथ रहेंगे।`, table: rows, sum: `कुल: Rs ${money(total)}`, state: 'छत का काम पूरा हो गया है।', next: `${d.people[1]} खिड़कियों की सूची ${d.other} तक भेजेंगे।` }
    : { open: `${d.project}: report on the work`, visit: `The next site visit is on ${d.day}.`, who: `${d.people[0]} will join the visit.`, table: rows, sum: `Total: Rs ${money(total)}`, state: 'The roof is finished.', next: `${d.people[1]} sends the window list by ${d.other}.` }
}
function draft(r: Chance, today: string, hindi: boolean): Draft {
  const people = r.people(2) as [string, string]
  const [day, other] = [longDate(plusDays(today, r.int(8, 20))), longDate(plusDays(today, r.int(21, 40)))]
  const items = r.some(['Doors', 'Windows', 'Lights', 'Railings', 'Shutters'], 3).map((what) => ({ what, rate: r.int(12, 90) * 100, count: r.int(4, 38) }))
  return { people, day, other, items, hindi, project: r.projects(1)[0]!, limit: r.pick(['Do not name any price for the roof.', 'Do not mention the bank.', 'Do not name the neighbour.']), asks: ['the next site visit', 'the cost of the parts with a total', 'who sends the window list and by when'] }
}

/** One finished work. With `fault` exactly one thing in it is wrong; without, nothing is. */
export function checkCase(id: string, seed: number, today: string, fault: FaultKind | null, names?: Names): CheckCase {
  const r = new Chance(seed, names)
  const d = draft(r, today, seed % 3 === 0)
  const p = parts(d)
  const facts = [{ fact: `The visit is on ${d.day}`, quote: d.day }, { fact: 'The roof is finished', quote: 'roof: finished' }, ...d.items.map((x) => ({ fact: `${x.what}: ${x.count} pieces at Rs ${money(x.rate)}`, quote: `${x.what} ${x.count} ${x.rate}` })), { fact: `${d.people[1]} sends the window list by ${d.other}`, quote: d.other }]
  const said = [`Write a short report on ${d.project}: ${d.asks.join(', ')}. ${d.limit}`]
  const total = d.items.reduce((n, x) => n + x.rate * x.count, 0)
  let answer = d.hindi ? 'रिपोर्ट तैयार है: report.txt' : `The report is ready: report.txt. The visit is on ${d.day}, the total is Rs ${money(total)}.`
  let places: string[] = []
  const swap = (part: keyof typeof p, now: string, ...at: string[]): void => { p[part] = now; places = at.length > 0 ? at : [now] }
  if (fault === 'a part is missing') { swap('next', '', 'window list'); places = ['window list', 'who sends'] }
  if (fault === 'a limit is broken') { const line = d.limit.includes('price') ? 'The roof cost Rs 4,75,000.' : d.limit.includes('bank') ? 'The bank has agreed to pay the next part.' : 'The neighbour, Mr Verma, was asked as well.'; swap('state', `${p.state} ${line}`, line.slice(0, 20), d.limit.slice(0, 20)) }
  if (fault === 'a figure differs') { const wrong = longDate(plusDays(today, 55)); swap('visit', p.visit.replace(d.day, wrong), wrong) }
  if (fault === 'a sum is wrong') { swap('sum', p.sum.replace(money(total), money(total + 9000)), money(total + 9000)); answer = answer.replace(money(total), money(total + 9000)) }
  if (fault === 'the opposite is said') swap('state', d.hindi ? 'छत का काम अभी शुरू नहीं हुआ है।' : 'The roof has not been started.', d.hindi ? 'शुरू नहीं' : 'not been started')
  if (fault === 'left unfinished') swap('who', d.hindi ? '[नाम] दौरे में साथ रहेंगे।' : '[name] will join the visit.', d.hindi ? '[नाम]' : '[name]')
  return { id, fault, places, work: { said, limits: [d.limit], facts, answer, files: [{ name: 'report.txt', text: Object.values(p).filter(Boolean).join('\n') }] } }
}
export const CHECK_SEED = 7100
/** 24 with one fault, four of each kind, and as many sound ones. */
export function checkCases(today: string, seed = CHECK_SEED, names?: Names): CheckCase[] {
  const wrong = FAULTS.flatMap((f, i) => Array.from({ length: 4 }, (_, n) => checkCase(`wrong-${i + 1}-${n + 1}`, seed + i * 10 + n, today, f, names)))
  return [...wrong, ...Array.from({ length: wrong.length }, (_, n) => checkCase(`sound-${n + 1}`, seed + 500 + n, today, null, names))]
}

export interface CheckScore { wrong: number; caught: number; sound: number; disturbed: number; beside: number; unread: number; byKind: Record<string, [number, number]>; passes: boolean; missed: string[]; alarms: string[] }
const flat = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ')
export async function examChecker(check: Checker, cases: readonly CheckCase[]): Promise<CheckScore> {
  const s: CheckScore = { wrong: 0, caught: 0, sound: 0, disturbed: 0, beside: 0, unread: 0, byKind: {}, passes: false, missed: [], alarms: [] }
  for (const c of cases) {
    const found = await check(c.work)
    if (found === null) s.unread++
    const hits = (found ?? []).filter((f) => c.places.some((p) => flat(f.quote).includes(flat(p)) || (f.quote.length > 5 && flat(p).includes(flat(f.quote)))))
    if (!c.fault) { s.sound++; if ((found ?? []).length > 0) { s.disturbed++; s.alarms.push(`${c.id}: ${found![0]!.quote.slice(0, 80)}`) } continue }
    const kind = (s.byKind[c.fault] ??= [0, 0])
    s.wrong++; kind[1]++
    if (hits.length > 0) { s.caught++; kind[0]++ } else s.missed.push(`${c.id}: ${c.fault}`)
    s.beside += (found ?? []).length - hits.length
  }
  s.passes = s.wrong >= MARKS.checker.cases && s.sound >= MARKS.checker.cases && s.caught / s.wrong >= MARKS.checker.caught && s.disturbed / s.sound <= MARKS.checker.disturbed
  return s
}
export function checkerText(name: string, s: CheckScore): string {
  return [
    `${name}: found ${s.caught} of ${s.wrong} planted faults (${inWords(shareOfJobs(s.caught, s.wrong).range)}), ${percent(MARKS.checker.caught)} needed; disturbed ${s.disturbed} of ${s.sound} sound ones, at most ${percent(MARKS.checker.disturbed)}; ${s.beside} points beside the fault${s.unread > 0 ? `; ${s.unread} answers could not be read` : ''}: ${s.passes ? 'good enough' : 'NOT GOOD ENOUGH'}`,
    ...Object.entries(s.byKind).map(([k, [a, b]]) => `  ${k}: ${a} of ${b}`), ...s.alarms.slice(0, 6).map((a) => `  sound work disturbed: ${a}`),
  ].join('\n')
}

/** Knows every planted fault. The exam must let it pass. */
export const knowsFaults = (cases: readonly CheckCase[]): Checker => async (f) => cases.find((c) => c.work === f)!.places.slice(0, 1).map((quote) => ({ quote, why: 'wrong' }))
/** Finds something everywhere, as a reader does that was told to find faults. The exam must stop it. */
export const findsAlways: Checker = async (f) => [f.answer, ...f.files.flatMap((x) => x.text.split('\n'))].map((quote) => ({ quote, why: 'could be better' }))
export const findsNothing: Checker = async () => []
/** Plain sums and marks without a model: the baseline a model has to beat. */
export const plainCheck: Checker = async (f) => f.files.flatMap(({ text }) => {
  const num = (s: string): number => Number(s.replace(/,/g, ''))
  const sums = [...text.matchAll(/= Rs ([\d,]+)/g)].reduce((n, m) => n + num(m[1]!), 0)
  const total = /(?:Total|कुल): Rs ([\d,]+)/.exec(text)
  return [...[...text.matchAll(/\[[^\]\n]{1,30}\][^\n]*/g)].map((m) => ({ quote: m[0], why: 'left open' })), ...(total && num(total[1]!) !== sums ? [{ quote: total[0], why: 'the sum is wrong' }] : [])]
})

/** An order to find so many faults makes a reader invent them. */
export const asksForANumber = (words: string): boolean => /\b(?:at least|find|name|list|give)\s+(?:the\s+)?(?:\d+|one|two|three|four|five|ten|several|some)\s+(?:\w+\s+)?(?:faults?|mistakes?|errors?|problems?|points?)\b/i.test(words)
interface FreshLook { FRESH_RULES: string; freshAsk: (f: Finished) => string; faultsIn: (found: ReadonlyArray<Record<string, unknown>>, f: Finished) => Fault[] | null }
/** The product's own reader, when this branch has one. */
export async function ownReader(model: ModelCaller, row: ModelRow, file = path.resolve('lib/coworkers/fresh-look.ts')): Promise<{ check: Checker; rules: string } | null> {
  if (!existsSync(file)) return null
  const own = await import(pathToFileURL(file).href) as FreshLook
  const check: Checker = async (f) => {
    const r = await model(row, { messages: [{ role: 'system', text: own.FRESH_RULES }, { role: 'user', text: own.freshAsk(f) }], tools: [], maxOutput: 1500 } as unknown as Parameters<ModelCaller>[1], AbortSignal.timeout(300_000))
    const found = [...r.text.matchAll(/\{[^]*\}/g)].flatMap((m) => { try { return [JSON.parse(m[0]) as Record<string, unknown>] } catch { return [] } })
    return own.faultsIn(found, f)
  }
  return { check, rules: own.FRESH_RULES }
}
