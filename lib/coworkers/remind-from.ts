/** The coworker's way to a reminder. Every date must stand in the person's own words in this talk, or in something read in this job. */
import { z } from 'zod'

import type { Query } from './db'
import { isDeadline } from './promise-words'
import { makeReminder, REMINDER_LIMITS, type ReminderFault } from './reminders'
import { proveDate, stands, type ProofFault, type Source } from './say-proof'
import { NotDoneError, type ToolContext } from './tools'

export const remindArgs = z.strictObject({
  title: z.string().trim().min(2).max(120).describe('What it is about'),
  dates: z.array(z.strictObject({
    on: z.iso.date(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().describe('Only if a time was said'), what: z.string().trim().min(2).max(160).describe('What is due on that day'),
    quote: z.string().trim().min(4).max(400).describe('The exact words that name this day'), from: z.string().max(12).nullable().describe('null: the person said it. Else the step in which you read it, such as t3c0'),
    daysBefore: z.number().int().min(1).max(REMINDER_LIMITS.daysBefore).nullable().describe('Ring also so many days before'),
  })).min(1).max(REMINDER_LIMITS.dates),
  waitFor: z.strictObject({ person: z.string().trim().min(2).max(80), subject: z.string().trim().min(2).max(120) }).nullable().describe('Only when an answer is awaited: from whom and about what, in the same words'),
  draft: z.string().max(4000).nullable().describe('Text that should lie ready that day, such as the mail that was promised'),
})
type Args = z.infer<typeof remindArgs>

const SAY: Readonly<Record<ProofFault | ReminderFault, string>> = {
  'words-not-found': 'these words were not said or read. Copy them exactly', 'no-day-in-the-words': 'these words name no day. Take the words that do', 'another-day': 'the words name another day', 'another-time': 'the words name another time',
  empty: 'nothing to remind of', 'too-many-dates': 'too many dates', 'too-many-reminders': 'the person has too many open reminders already', 'all-in-the-past': 'all these days are over', 'in-the-past': 'this day is over', 'not-a-day': 'there is no such day', 'not-found': 'not found',
}
const PER_JOB = 5

export async function remindFrom(q: Query, a: Args, c: ToolContext, now: Date): Promise<{ made: true; dates: number }> {
  const [job] = await q<{ goal: string; createdAt: Date; label: number; sawOutsideText: boolean }>(`SELECT "goal","createdAt","label","sawOutsideText" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL FOR UPDATE`, c.orgId, c.jobId, c.userId)
  if (!job) throw new NotDoneError('only the coworker that leads the job may do this')
  if ((await q(`SELECT 1 AS x FROM "CoworkerReminder" WHERE "organizationId" = $1 AND "jobId" = $2`, c.orgId, c.jobId)).length >= PER_JOB) throw new NotDoneError('enough reminders from one talk: name the rest in your answer')
  const said = await q<{ text: string; createdAt: Date }>(`SELECT "text","createdAt" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person'`, c.orgId, c.jobId)
  const spoken: Source[] = [{ text: job.goal, at: job.createdAt, spoken: true }, ...said.map((m) => ({ text: m.text, at: m.createdAt, spoken: true }))]
  const steps = [...new Set(a.dates.flatMap((d) => (d.from ? [d.from] : [])))]
  const read = steps.length === 0 ? [] : await q<{ requestKey: string; result: unknown; at: Date }>(`SELECT "requestKey","result", COALESCE("finishedAt","createdAt") AS "at" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = ANY($3::text[]) AND "status" = 'done' AND "risk" = 'R'`, c.orgId, c.jobId, steps)
  const dates = a.dates.map((d) => {
    const from = d.from === null ? spoken : read.filter((r) => r.requestKey === d.from).map((r) => ({ text: words(r.result), at: r.at, spoken: false }))
    const p = proveDate(d, from)
    if (!p.ok) throw new NotDoneError(`"${d.what}" on ${d.on}: ${SAY[p.why]}`)
    return { on: d.on, time: p.time, what: d.what, daysBefore: d.daysBefore, quote: d.quote, due: p.timeSaid && isDeadline(d.quote) }
  })
  if (a.waitFor && !a.dates.some((d) => stands(a.waitFor!.person, d.quote) && stands(a.waitFor!.subject, d.quote))) throw new NotDoneError('the words you quote must name the person and the thing that is awaited')
  const r = await makeReminder(q, c, { title: a.title, dates, draft: a.draft, jobId: c.jobId, waitFor: a.waitFor, label: job.label, fromOutside: job.sawOutsideText }, now)
  if (!r.ok) throw new NotDoneError(SAY[r.why])
  return { made: true, dates: dates.length }
}

/** All text inside a result, whatever its form. */
const words = (v: unknown): string => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(words).join('\n') : v !== null && typeof v === 'object' ? Object.values(v).map(words).join('\n') : v === null || v === undefined ? '' : String(v))
