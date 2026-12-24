import { z } from 'zod'

import { dropAgain, openAgain } from '@/lib/coworkers/again'
import { dropReminder, makeReminder, markDate, moveDate, REMINDER_LIMITS, reminders, takeBackChange, waitingFor } from '@/lib/coworkers/reminders'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Dates Forge will remind this person of, jobs a coworker will look at again, and people they wait for. */
export const GET = route(async (c) => c.db.tx(async (q) => ({ reminders: await reminders(q, c.who), looks: await openAgain(q, c.who), waiting: await waitingFor(q, c.who) })))

const id = z.string().min(1).max(100)
const date = z.object({ on: z.iso.date(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), what: z.string().trim().min(1).max(300), daysBefore: z.int().min(0).max(REMINDER_LIMITS.daysBefore).nullable().optional(), due: z.boolean().optional() }).strict()
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('make'), title: z.string().trim().min(1).max(200), dates: z.array(date).min(1).max(REMINDER_LIMITS.dates) }).strict(),
  z.object({ what: z.literal('move'), id, on: z.iso.date(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }).strict(),
  z.object({ what: z.literal('mark'), id, state: z.enum(['open', 'done', 'dropped']) }).strict(),
  z.object({ what: z.enum(['drop', 'drop-look', 'take-back']), id }).strict(),
])
export const POST = route(async (c, b) => c.db.tx(async (q) => {
  if (b.what === 'make') { const r = await makeReminder(q, c.who, b, new Date()); return r.ok ? { id: r.id } : refused(r.why) }
  if (b.what === 'move') { const r = await moveDate(q, c.who, b.id, b.on, b.time, new Date()); return r === 'moved' ? { ok: true } : refused(r, r === 'not-found' ? 404 : 409) }
  const done = b.what === 'mark' ? await markDate(q, c.who, b.id, b.state, new Date()) : b.what === 'drop' ? await dropReminder(q, c.who, b.id) : b.what === 'take-back' ? await takeBackChange(q, c.who, b.id, new Date()) : await dropAgain(q, c.who, b.id)
  return done ? { ok: true } : refused('not-found', 404)
}), body)
