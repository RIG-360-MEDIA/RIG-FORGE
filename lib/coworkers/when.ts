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
  z.strictObject({ every: z.literal('month'), date: z.number().int().min(1).max(31).describe('In a shorter month, its last day'), time }),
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
/** How often Forge looks whether something new is there. */
export const LOOK_EVERY_MS = 5 * 60_000
export const NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** Whole days since 1970 in India. */
const dayOf = (ms: number): number => Math.floor((ms + OFFSET) / DAY)
const weekday = (day: number): number => ((((day + 3) % 7) + 7) % 7) + 1
/** Weeks since 1970, each from Monday to Sunday. */
const weekNo = (day: number): number => Math.floor((day + 3) / 7)
/** Every second week, counted from the week of `from`. */
const itsWeek = (r: Extract<Rule, { every: 'week' }>, day: number): boolean => r.weeks !== 2 || (weekNo(day) - (r.from ? weekNo(Date.parse(r.from) / DAY) : 0)) % 2 === 0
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
  for (let day = dayOf(after.getTime()), n = 0; n < 63; day++, n++) {
    if (at(day) <= after.getTime()) continue
    if (r.every === 'day' || (r.every === 'week' && r.days.includes(weekday(day)) && itsWeek(r, day))) return new Date(at(day))
    if (r.every === 'month') {
      const d = new Date(day * DAY)
      const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
      if (d.getUTCDate() === Math.min(r.date, last)) return new Date(at(day))
    }
  }
  return null
}

export function ruleInWords(r: Rule): string {
  if (r.every === 'happening') return 'As soon as something new is there'
  const [h, m] = r.time.split(':').map(Number) as [number, number]
  const t = `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`
  if (r.every === 'once') return `Once, on ${r.on} at ${t}`
  if (r.every === 'day') return `Every day at ${t}`
  if (r.every === 'month') return `On day ${r.date} of every month at ${t}`
  const days = [...new Set(r.days)].sort()
  const names = days.map((d) => NAMES[d - 1]).join(', ').replace(/, ([^,]*)$/, ' and $1')
  return r.weeks === 2 ? `Every second week on ${names} at ${t}` : `Every ${days.join() === '1,2,3,4,5' ? 'weekday' : names} at ${t}`
}
