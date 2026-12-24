/** Some machines of our own are on for only a part of the day. A job that finds one off waits for it, and the person reads until when. */
import { z } from 'zod'

const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
/** Indian time. `from` may be later than `to`: on in the evening, off in the morning. */
export const hoursSchema = z.strictObject({ from: clock, to: clock }).refine((h) => h.from !== h.to, 'on and off at the same time')
export type Hours = z.infer<typeof hoursSchema>

/** From the settings of a model as they stand in the database. Null: it is always on, or they cannot be read. */
export const hoursOf = (settings: unknown): Hours | null => z.object({ hours: hoursSchema.optional() }).safeParse(settings).data?.hours ?? null

const OFFSET = 330
const DAY = 24 * 60
const minutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))

/** When it comes on. Null: by its hours it is on now. */
export function opensAt(h: Hours, now: Date): Date | null {
  const today = Math.floor(now.getTime() / 60_000)
  const at = (today + OFFSET) % DAY
  const [from, to] = [minutes(h.from), minutes(h.to)]
  const on = from < to ? at >= from && at < to : at >= from || at < to
  return on ? null : new Date((today + ((from - at + DAY) % DAY)) * 60_000)
}

/** "6:07 pm" */
export function clockWords(t: string): string {
  const m = minutes(t)
  const h = Math.floor(m / 60)
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

export const offNow = (name: string, h: Hours): string =>
  `${name} is off at this time of day. It is on from ${clockWords(h.from)} to ${clockWords(h.to)}, and this job goes on by itself then. If it cannot wait, start it again with another model.`
