/** When a repeating job is next due, in Indian time (one zone, no clock changes). Plain sums, so it can be tested fully. */
import { z } from 'zod'

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe('Indian time, such as 09:00')
export const ruleSchema = z.discriminatedUnion('every', [
  z.strictObject({ every: z.literal('once'), on: z.iso.date(), time }),
  z.strictObject({ every: z.literal('day'), time }),
  z.strictObject({
    every: z.literal('week'), days: z.array(z.number().int().min(1).max(7)).min(1).max(7).describe('1 is Monday, 7 is Sunday'), time,
    weeks: z.literal(2).optional().describe('2: only every second week. Leave it out for every week'), from: z.iso.date().optional().describe('With weeks 2: a day in a week when it runs'),
  }),
  z.strictObject({
    every: z.literal('month'), date: z.number().int().min(1).max(31).optional().describe('In a shorter month, its last day. Either this, or nth with day'),
    nth: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal('last')]).optional().describe('With day: the second Tuesday, the last working day'),
    day: z.union([z.number().int().min(1).max(7), z.literal('working')]).optional().describe('1 is Monday, 7 is Sunday. working: Monday to Friday; holidays are not known'), time,
    months: z.number().int().min(2).max(12).optional().describe('3: only every third month. Leave it out for every month'), from: z.iso.date().optional().describe('Needed with months: a day in a month when it runs'),
  }).refine((r) => (r.nth === undefined) === (r.day === undefined) && (r.date === undefined) !== (r.nth === undefined), 'give either date, or nth and day')
    .refine((r) => (r.months === undefined) === (r.from === undefined), 'months and from belong together'),
])
export type TimedRule = z.infer<typeof ruleSchema>
/** Not at a time but when something new stands in Forge. Only a person sets this, on the page. */
export const anyRuleSchema = z.discriminatedUnion('every', [...ruleSchema.options, z.strictObject({ every: z.literal('happening') })])
export type Rule = z.infer<typeof anyRuleSchema>
/** How often something is looked at: also more than once a day, never only once. */
export const lookSchema = z.discriminatedUnion('every', [z.strictObject({ every: z.literal('hours'), hours: z.number().int().min(1).max(12) }), ruleSchema.options[1], ruleSchema.options[2], ruleSchema.options[3]])
export type LookRule = z.infer<typeof lookSchema>
export const nextLook = (r: LookRule, after: Date): Date => (r.every === 'hours' ? new Date(after.getTime() + r.hours * 3_600_000) : nextTime(r, after)!)
export const lookInWords = (r: LookRule): string => (r.every === 'hours' ? (r.hours === 1 ? 'Every hour' : `Every ${r.hours} hours`) : ruleInWords(r))

const OFFSET = 330 * 60_000
const DAY = 86_400_000
/** Once a year is the rarest. */
const LOOK_DAYS = 400
/** How often Forge looks whether something new is there. */
export const LOOK_EVERY_MS = 5 * 60_000
const NTH = ['first', 'second', 'third', 'fourth']
export const NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** Whole days since 1970 in India. */
const dayOf = (ms: number): number => Math.floor((ms + OFFSET) / DAY)
const weekday = (day: number): number => ((((day + 3) % 7) + 7) % 7) + 1
/** Weeks since 1970, each from Monday to Sunday. */
const weekNo = (day: number): number => Math.floor((day + 3) / 7)
/** Every second week, counted from the week of `from`. */
const itsWeek = (r: Extract<Rule, { every: 'week' }>, day: number): boolean => r.weeks !== 2 || (weekNo(day) - (r.from ? weekNo(Date.parse(r.from) / DAY) : 0)) % 2 === 0
type Monthly = Extract<Rule, { every: 'month' }>
/** Months since the year 0. */
const monthNo = (d: Date): number => d.getUTCFullYear() * 12 + d.getUTCMonth()
const itsMonth = (r: Monthly, d: Date): boolean => !r.months || !r.from || (monthNo(d) - monthNo(new Date(`${r.from}T00:00:00Z`))) % r.months === 0
/** Is it the day in its month: the 31st or the last there is, the second Tuesday, the last working day? */
function itsDay(r: Monthly, d: Date): boolean {
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  const date = d.getUTCDate()
  if (r.date !== undefined) return date === Math.min(r.date, last)
  const wd = weekday(d.getTime() / DAY)
  const fits = (n: number): boolean => (r.day === 'working' ? n <= 5 : n === r.day)
  if (!fits(wd)) return false
  /** The weekday so many days from this one. */
  const at = (by: number): number => ((((wd - 1 + by) % 7) + 7) % 7) + 1
  const between = (from: number, to: number): number => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i).filter((x) => fits(at(x - date))).length
  return r.nth === 'last' ? between(date + 1, last) === 0 : between(1, date) === r.nth
}
/** 1 is Monday, in India. */
export const weekdayOf = (d: Date): number => weekday(dayOf(d.getTime()))
export const indiaDate = (ms: number): string => new Date(ms + OFFSET).toISOString().slice(0, 10)

/** "23 December 2026", in India. */
export const dayInWords = (d: Date): string => { const [y, m, day] = indiaDate(d.getTime()).split('-').map(Number) as [number, number, number]; return `${day} ${MONTHS[m - 1]} ${y}` }

/** The first time after `after`, or null when there is none left. */
export function nextTime(r: Rule, after: Date): Date | null {
  if (r.every === 'happening') return new Date(after.getTime() + LOOK_EVERY_MS)
  const [h, m] = r.time.split(':').map(Number) as [number, number]
  const at = (day: number): number => day * DAY - OFFSET + (h * 60 + m) * 60_000
  if (r.every === 'once') {
    const t = at(Date.parse(r.on) / DAY)
    return t > after.getTime() ? new Date(t) : null
  }
  for (let day = dayOf(after.getTime()), n = 0; n < LOOK_DAYS; day++, n++) {
    if (at(day) <= after.getTime()) continue
    if (r.every === 'day' || (r.every === 'week' && r.days.includes(weekday(day)) && itsWeek(r, day))) return new Date(at(day))
    if (r.every === 'month') { const d = new Date(day * DAY); if (itsMonth(r, d) && itsDay(r, d)) return new Date(at(day)) }
  }
  return null
}

/** "9 am", "4:30 pm". */
export function clockInWords(time: string): string {
  const [h, m] = time.split(':').map(Number) as [number, number]
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`
}

export function ruleInWords(r: Rule): string {
  if (r.every === 'happening') return 'As soon as something new is there'
  const t = clockInWords(r.time)
  if (r.every === 'once') return `Once, on ${r.on} at ${t}`
  if (r.every === 'day') return `Every day at ${t}`
  if (r.every === 'month') {
    const which = r.date !== undefined ? `On day ${r.date}` : `On the ${r.nth === 'last' ? 'last' : NTH[r.nth! - 1]} ${r.day === 'working' ? 'working day (Monday to Friday)' : NAMES[(r.day ?? 1) - 1]}`
    return !r.months ? `${which} of every month at ${t}` : r.months === 12 ? `${which} of ${MONTHS[Number(r.from!.slice(5, 7)) - 1]}, every year at ${t}` : `${which}, every ${r.months} months at ${t}, counted from ${MONTHS[Number(r.from!.slice(5, 7)) - 1]}`
  }
  const days = [...new Set(r.days)].sort()
  const names = days.map((d) => NAMES[d - 1]).join(', ').replace(/, ([^,]*)$/, ' and $1')
  return r.weeks === 2 ? `Every second week on ${names} at ${t}` : `Every ${days.join() === '1,2,3,4,5' ? 'weekday' : names} at ${t}`
}
