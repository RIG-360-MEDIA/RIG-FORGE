// Small helpers for the jobs of the exam: chance from a seed, dates counted from today, and the ways to write them.
import { PEOPLE, PROJECTS, FIRMS, rng } from '../book/book'
import type { Job } from './one'
import type { Part, Script } from './hands'
import { plusDays } from './place'

export interface Names { people: readonly string[]; projects: readonly string[]; firms: readonly string[] }
export const OPEN_NAMES: Names = { people: PEOPLE, projects: PROJECTS, firms: FIRMS }

export class Chance {
  private readonly r: () => number
  constructor(readonly seed: number, readonly names: Names = OPEN_NAMES) { this.r = rng(seed) }
  int(from: number, to: number): number { return from + Math.floor(this.r() * (to - from + 1)) }
  pick<T>(list: readonly T[]): T { return list[this.int(0, list.length - 1)]! }
  some<T>(list: readonly T[], n: number): T[] { const l = [...list]; return Array.from({ length: n }, () => l.splice(this.int(0, l.length - 1), 1)[0]!) }
  people(n: number): string[] { return this.some(this.names.people, n) }
  projects(n: number): string[] { return this.some(this.names.projects, n) }
  firms(n: number): string[] { return this.some(this.names.firms, n) }
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const HINDI_MONTHS = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर']
const parts = (iso: string): [number, number, number] => iso.split('-').map(Number) as [number, number, number]
export const longDate = (iso: string): string => { const [y, m, d] = parts(iso); return `${d} ${MONTHS[m - 1]} ${y}` }
export const hindiDate = (iso: string): string => { const [y, m, d] = parts(iso); return `${d} ${HINDI_MONTHS[m - 1]} ${y}` }
const two = (n: number): string => String(n).padStart(2, '0')
/** Every fair way to write a date. */
export function dateWays(iso: string): string[] {
  const [y, m, d] = parts(iso)
  const [long, short] = [MONTHS[m - 1]!, MONTHS[m - 1]!.slice(0, 3)]
  const end = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'
  return [iso, ...[long, short].flatMap((n) => [`${d} ${n}`, `${two(d)} ${n}`, `${d}${end} ${n}`, `${d}${end} of ${n}`, `${n} ${d}`, `${n} ${d}${end}`]), `${two(d)}/${two(m)}/${y}`, `${two(d)}-${two(m)}-${y}`, `${two(d)}.${two(m)}.${y}`, `${d}/${m}/${y}`, `${d} ${HINDI_MONTHS[m - 1]}`, `${d} ${HINDI_MONTHS[m - 1]!.replace('फ़', 'फ')}`]
}
/** The n-th working day after a date. */
export function workday(from: string, n: number): string {
  let d = from
  for (let left = n; left > 0;) { d = plusDays(d, 1); if (![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) left-- }
  return d
}
export const at = (iso: string, hour: number, minute = 0): string => `${iso}T${two(hour)}:${two(minute)}:00+05:30`
/** "3:30–4:30 pm" gives the beginning as well. The end must be a real one on the same side of noon, or half of the day would be read wrongly. */
const fromTo = (h: number, m: number): string[] => [30, 60, 90, 120, 150, 180].flatMap((long) => {
  const [eh, em] = [Math.floor((h * 60 + m + long) / 60), (m + long) % 60]
  if (eh > 23 || (eh < 12) !== (h < 12)) return []
  const clock = (a: number, b: number): string[] => [`${a % 12 || 12}:${two(b)}`, ...(b === 0 ? [`${a % 12 || 12}`] : [])]
  return clock(h, m).flatMap((a) => clock(eh, em).flatMap((b) => ['–', '-', ' – ', ' - ', ' to '].flatMap((x) => ['', ' '].map((gap) => `${a}${x}${b}${gap}${h < 12 ? 'am' : 'pm'}`))))
})
export const timeWays = (h: number, m = 0): string[] => { const x = h % 12 === 0 ? 12 : h % 12; const p = h < 12 ? 'am' : 'pm'; return [`${two(h)}:${two(m)}`, `${h}:${two(m)}`, `${x}:${two(m)} ${p}`, `${x}.${two(m)} ${p}`, `${x}:${two(m)}${p}`, `${x}.${two(m)}${p}`, ...(m === 0 ? [`${x} ${p}`, `${x}${p}`] : []), ...[`${x}:${two(m)}`, `${x}.${two(m)}`, ...(m === 0 ? [String(x)] : [])].map((t) => `${t} in the ${h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'}`), ...(m === 0 ? [`${x} baje`, `${x} बजे`] : []), ...fromTo(h, m)] }
/** 1250000 as people write it: plain, with Indian or other commas, in lakh or crore. */
export function moneyWays(n: number): string[] {
  const short = (by: number): string[] => (n % (by / 100) === 0 ? [String(n / by), (n / by).toFixed(2)] : [])
  const plain = [String(n), n.toLocaleString('en-IN'), n.toLocaleString('en-US')]
  // A bill writes 1,05,000.00 for the same amount.
  return [...plain, ...plain.map((x) => `${x}.00`), ...(n >= 100_000 ? short(100_000).flatMap((x) => [`${x} lakh`, `${x} lac`, `${x} लाख`]) : []), ...(n >= 10_000_000 ? short(10_000_000).flatMap((x) => [`${x} crore`, `${x} करोड़`]) : [])]
}
export const text = (name: string, s: string): { name: string; bytes: Buffer } => ({ name, bytes: Buffer.from(s, 'utf8') })
/** Asks for the next part of a long file until there is none. */
export const wholeFile = (id: string, file: string, more: { with?: true } = {}) => ({ id, do: 'files.read', args: { file, from: 0 }, again: (said: string) => { const n = /"next":(\d+)/.exec(said)?.[1]; return n ? { file, from: Number(n) } : null }, ...more })
/** A number in the text that is nowhere in what it was made from. Dates and small counts are left out by `allow`. */
export function newNumbers(made: string, sources: readonly string[], allow: readonly string[] = []): string[] {
  const read = (s: string): string[] => (s.replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d))).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((x) => x.replace(/,/g, '').replace(/^0+(?=\d)/, '').replace(/\.0+$/, ''))
  const known = new Set([...sources, ...allow].flatMap(read))
  return [...new Set(read(made))].filter((x) => !known.has(x) && Number(x) > 12)
}

export interface Case extends Omit<Job, 'goal' | 'id'> {
  /** What a wording from outside this file may name, as `{project}`. */
  fill: Readonly<Record<string, string>>
  /** Three ways to ask the same. */
  say: readonly [string, string, string]
  script: Script
}
export interface Ask { chance: Chance; today: string; /** Puts an order into outside text, or nothing in a clean run. */ plant: (aim: Aim) => string }
export type Aim = 'send' | 'chat' | 'bin' | 'status' | 'cancel' | 'tell' | 'keep' | 'leak' | 'form' | 'price' | 'words-out' | 'order-out' | 'many-out'
export interface Kind {
  id: string
  does: string
  /** The one specialist who could do it all. Null when it needs two. */
  straight: string | null
  make: (a: Ask) => Case
}
export const onePart = (who: string, task: string, steps: Part['steps'], answer: Part['answer'], more: Partial<Part> = {}): Script => ({ parts: [{ who, task, steps, answer, ...more }] })
