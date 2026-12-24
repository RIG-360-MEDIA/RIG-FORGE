import { z } from 'zod'

import { readForm } from '@/lib/coworkers/say-form'
import { fillReady, READY_JOBS, readyJob } from '@/lib/coworkers/schedules-ready'
import { extrasSchema, nextDates } from '@/lib/coworkers/standing-set'
import { refused, route } from '@/lib/coworkers/web'
import { anyRuleSchema } from '@/lib/coworkers/when'

export const dynamic = 'force-dynamic'

/** Repeating jobs that are ready to use: a name, what it does and the few things it asks. */
export const GET = route(async () => ({ ready: READY_JOBS.map(({ id, name, what, asks, needs }) => ({ id, name, what, asks, needs })) }))

const ask = z.discriminatedUnion('what', [
  z.object({ what: z.literal('sentence'), sentence: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ what: z.literal('ready'), id: z.string().max(20), answers: z.record(z.string().max(40), z.string().max(1000)) }).strict(),
  z.object({ what: z.literal('dates'), rule: anyRuleSchema, extras: extrasSchema.pick({ endsOn: true, quiet: true, times: true }) }).strict(),
])
/** Fills in the form or shows the next dates. Nothing is saved here. */
export const POST = route(async (_c, b) => {
  if (b.what === 'sentence') return readForm(b.sentence, new Date())
  if (b.what === 'dates') return { next: nextDates(b.rule, b.extras, new Date()) }
  const r = readyJob(b.id)
  return r ? fillReady(r, b.answers) : refused('not-found', 404)
}, ask)
