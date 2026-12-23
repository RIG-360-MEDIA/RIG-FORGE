/** What a coworker can do about its own later work: notes for the next run, and looking again. It never widens a right. */
import { z } from 'zod'

import { AGAIN_LIMITS, lookAgain, type AgainFault } from './again'
import type { CoworkerDb } from './db'
import { all, N, T, YES } from './gives'
import { remindArgs, remindFrom } from './remind-from'
import { MAX_NOTES } from './standing'
import { defineAction, NotDoneError, type ToolDef } from './tools'
import { handInWording } from './wording'

const FAULT: Readonly<Record<AgainFault, string>> = {
  'too-soon': 'at least one minute from now', 'too-late': 'at most seven days from now: for later, make a reminder with standing__remind', 'cannot-read-the-time': 'write it as 2027-01-07 09:00, or minutes as 45',
  'five-are-open': `${AGAIN_LIMITS.open} are open for this person already: say in your answer what should be looked at again`, 'twenty-today': 'enough for today: say in your answer what should be looked at again', 'no-such-job': 'only the coworker that leads the job may do this',
}

export function standingTools(db: CoworkerDb, now: () => number = Date.now): ToolDef[] {
  return [{
    id: 'standing', name: 'Its own later work', about: 'look again later by yourself, remind the person on a day, notes for the next run',
    actions: {
      notes: defineAction({
        risk: 'D', planFirst: 'open', returns: all({ kept: YES }),
        describe: 'Your notes for the next run of this repeating job. They replace the old ones, so write all that still matters.',
        args: z.strictObject({
          notes: z.string().max(MAX_NOTES).describe('Seen, told and still open, in short lines'),
          nothingNew: z.boolean().default(false).describe('True only if the person needs to hear nothing at all'),
          goalMet: z.string().trim().min(1).max(500).nullable().optional().describe('Only when the goal is reached: what shows it'),
        }),
        summary: (a) => (a.nothingNew ? 'Notes for the next run; nothing new' : 'Notes for the next run'),
        run: async (a, c) => {
          const rows = await db.tx((q) => q(`UPDATE "CoworkerJob" SET "handOn" = $3::jsonb WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $4 AND "scheduleId" IS NOT NULL AND "parentJobId" IS NULL RETURNING "id"`, c.orgId, c.jobId, JSON.stringify(a), c.userId))
          if (rows.length === 0) throw new NotDoneError('only a repeating job has notes')
          return { result: { kept: true }, label: 'public', outsideText: false }
        },
      }),
      again: defineAction({
        risk: 'D', planFirst: 'open', returns: all({ at: T }),
        describe: 'Come back to this talk by yourself at a later time and look again, such as when a page or an answer is awaited. From one minute to seven days. Then finish this answer; do not wait.',
        args: z.strictObject({ when: z.string().max(20).describe('Indian time as 2027-01-07 09:00, or minutes from now as 45'), why: z.string().trim().min(3).max(500).describe('What to look at, and what you hope to find') }),
        summary: (a) => `Look again (${a.when}): ${a.why}`,
        run: async (a, c) => {
          const r = await db.tx((q) => lookAgain(q, c, c.jobId, a.when, a.why, new Date(now())))
          if (!r.ok) throw new NotDoneError(`${r.why}: ${FAULT[r.why]}`)
          return { result: { at: r.at.toISOString() }, label: 'public', outsideText: false }
        },
      }),
      remind: defineAction({
        risk: 'D', planFirst: 'open', returns: all({ made: YES, dates: N }),
        describe: 'Remind the person on one day or a list of days: what they promised ("I will send it on Friday"), what they wait for, or all dates of a tender in one call. It only rings their bell; nothing is sent.',
        args: remindArgs, summary: (a) => `Remind of ${a.title}: ${a.dates.slice(0, 3).map((d) => d.on).join(', ')}${a.dates.length > 3 ? ' …' : ''}`,
        run: async (a, c) => ({ result: await db.tx((q) => remindFrom(q, a, c, new Date(now()))), label: 'private', outsideText: false }),
      }),
      wording: defineAction({
        risk: 'D', planFirst: 'open', returns: all({ card: z.enum(['made', 'there-already']) }),
        describe: 'Hand in the whole task of the repeating job in better words. The person sees old and new side by side and decides.',
        args: z.strictObject({ task: z.string().trim().min(3).max(8000).describe('The whole new task'), why: z.string().trim().min(3).max(300).describe('One or two sentences: what went wrong, and what is different now') }),
        summary: (a) => `Better words for a repeating job: ${a.why}`,
        run: async (a, c) => ({ result: await db.tx((q) => handInWording(q, a, c, new Date(now()))), label: 'private', outsideText: false }),
      }),
    },
  }]
}
