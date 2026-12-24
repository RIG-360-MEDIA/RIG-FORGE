import { z } from 'zod'

import { readForm } from '@/lib/coworkers/say-form'
import { fillReady, READY_JOBS, readyJob } from '@/lib/coworkers/schedules-ready'
import { extrasSchema, nextDates, NO_EXTRAS, settingsFault, settingsInWords } from '@/lib/coworkers/standing-set'
import { refused, route } from '@/lib/coworkers/web'
import { anyRuleSchema, ruleInWords } from '@/lib/coworkers/when'

export const dynamic = 'force-dynamic'

/** Repeating jobs that are ready to use: a name, what it does and the few things it asks. */
export const GET = route(async () => ({ ready: READY_JOBS.map(({ id, name, what, asks, needs, coworkerId, rule }) => ({ id, name, what, asks, needs, coworkerId, when: ruleInWords(rule) })) }))

const ask = z.discriminatedUnion('what', [
  z.object({ what: z.literal('sentence'), sentence: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ what: z.literal('ready'), id: z.string().max(20), answers: z.record(z.string().max(40), z.string().max(1000)) }).strict(),
  z.object({ what: z.literal('dates'), rule: anyRuleSchema, extras: extrasSchema.partial() }).strict(),
])
/** Fills in the form or shows the next dates, with the settings in plain words and why it could not be saved. Nothing is saved here. */
export const POST = route(async (_c, b) => {
  const now = new Date()
  if (b.what === 'sentence') {
    const form = readForm(b.sentence, now)
    return { ...form, next: form.rule ? nextDates(form.rule, { ...NO_EXTRAS, endsOn: form.endsOn, times: form.times }, now) : [] }
  }
  if (b.what === 'dates') {
    const extras = { ...NO_EXTRAS, ...b.extras }
    return { when: ruleInWords(b.rule), settings: settingsInWords(extras), next: nextDates(b.rule, extras, now), why: settingsFault('job', b.rule, extras, now) }
  }
  const r = readyJob(b.id)
  if (!r) return refused('not-found', 404)
  const form = fillReady(r, b.answers)
  return { ...form, when: ruleInWords(form.rule), settings: settingsInWords(form.extras), next: nextDates(form.rule, form.extras, now) }
}, ask)
