/** What a coworker can do about its own later work: notes for the next run, and looking again. It never widens a right. */
import { z } from 'zod'

import { AGAIN_LIMITS, lookAgain, type AgainFault } from './again'
import type { CoworkerDb } from './db'
import { all, list, N, T, YES } from './gives'
import { changeArgs, changeReminder, openDates } from './remind-change'
import { remindArgs, remindFrom } from './remind-from'
import { putText } from './reminders'
import { MAX_NOTES } from './standing'
import { defineAction, NotDoneError, type ToolDef } from './tools'
import { WAKE_LIMITS, wakeWhen, type WakeFault } from './wake-when'
import { handInWording } from './wording'

const FAULT: Readonly<Record<AgainFault, string>> = {
  'too-soon': 'at least one minute from now', 'too-late': 'at most 90 days from now: for later, make a reminder with standing__remind', 'talk-is-gone-by-then': 'this firm deletes old talks before that day: make a reminder with standing__remind', 'cannot-read-the-time': 'write it as 2027-01-07 09:00, or minutes as 45',
  'five-are-open': `${AGAIN_LIMITS.open} are open for this person already: say in your answer what should be looked at again`, 'twenty-today': 'enough for today: say in your answer what should be looked at again', 'no-such-job': 'only the coworker that leads the job may do this',
}

const WAIT_WORDS = { 'new-file': 'a new file', 'proposal-answer': 'an answer to a proposal', 'site-question': 'a question or answer from a site', email: 'the email', 'calendar-change': 'a change in the calendar', 'drive-file': 'a new file in Google Drive' } as const
const NO_WAKE: Readonly<Record<WakeFault, string>> = {
  'no-such-job': 'only the coworker that leads the job may do this', 'no-such-project': 'the person does not work on this project: take the id from projects__list', 'no-such-answer': 'begin with mailwatch__answer and give the id it returns, only for an email',
  'only-an-admin-sees-proposals': 'this person cannot see proposals in Forge', 'cannot-read-the-time': 'write it as 2027-01-07 09:00', 'too-soon': 'at least one minute from now', 'too-late': `at most ${WAKE_LIMITS.days} days from now`, 'talk-is-gone-by-then': 'this firm deletes old talks before that day: choose an earlier one',
  'ten-are-open': 'enough is waited for already: say in your answer what is still missing', 'twenty-today': 'enough for today: say in your answer what is still missing', empty: 'say why',
}

export function standingTools(db: CoworkerDb, now: () => number = Date.now): ToolDef[] {
  return [{
    id: 'standing', name: 'Its own later work', about: 'look again later by yourself, set, move or end a reminder, notes for the next run',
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
        describe: 'Come back to this talk by yourself at a later time and look again, such as when a page or an answer is awaited. From one minute to 90 days. Then finish this answer; do not wait.',
        args: z.strictObject({ when: z.string().max(20).describe('Indian time as 2027-01-07 09:00, or minutes from now as 45'), why: z.string().trim().min(3).max(500).describe('What to look at, and what you hope to find') }),
        summary: (a) => `Look again (${a.when}): ${a.why}`,
        run: async (a, c) => {
          const r = await db.tx((q) => lookAgain(q, c, c.jobId, a.when, a.why, new Date(now())))
          if (!r.ok) throw new NotDoneError(`${r.why}: ${FAULT[r.why]}`)
          return { result: { at: r.at.toISOString() }, label: 'public', outsideText: false }
        },
      }),
      wait: defineAction({
        risk: 'D', planFirst: 'open', returns: all({ until: T }),
        describe: 'Go on with this talk by yourself as soon as something comes: a new file in a project, an answer to a proposal, a question or answer from a site, an email that is awaited, an event made, moved or cancelled in their calendar, or a new file in Google Drive (both only by them or a colleague). Better than looking again and again. Then finish this answer; do not wait.',
        args: z.strictObject({
          for: z.enum(['new-file', 'proposal-answer', 'site-question', 'email', 'calendar-change', 'drive-file']), project: z.string().max(60).nullable().describe('Id of the project, or null for all of the person’s projects. null for the last three'),
          answer: z.string().max(60).nullable().describe('For an email: the id from mailwatch__answer. Else null'), until: z.string().max(20).nullable().describe(`Indian time as 2027-01-07 09:00: if nothing came by then you hear that. At most ${WAKE_LIMITS.days} days. null is ${WAKE_LIMITS.usual} days`),
          why: z.string().trim().min(3).max(500).describe('What you will do with it'),
        }),
        summary: (a) => `Go on when ${WAIT_WORDS[a.for]} comes: ${a.why}`,
        run: async (a, c) => {
          const r = await db.tx((q) => wakeWhen(q, c, c.jobId, { on: ({ 'new-file': 'new-file', 'proposal-answer': 'proposal-reply', 'site-question': 'question', email: 'mail', 'calendar-change': 'event', 'drive-file': 'drive-file' } as const)[a.for], projectId: a.project, waitId: a.answer, until: a.until, why: a.why, byPerson: false }, new Date(now())))
          if (!r.ok) throw new NotDoneError(`${r.why}: ${NO_WAKE[r.why]}`)
          return { result: { until: r.until.toISOString() }, label: 'public', outsideText: false }
        },
      }),
      remind: defineAction({
        risk: 'D', planFirst: 'open', returns: all({ made: YES, dates: N }),
        describe: 'Remind the person on one day or a list of days: what they promised ("I will send it on Friday"), what they wait for, or all dates of a tender in one call. It only rings their bell; nothing is sent.',
        args: remindArgs, summary: (a) => `Remind of ${a.title}: ${a.dates.slice(0, 3).map((d) => d.on).join(', ')}${a.dates.length > 3 ? ' …' : ''}`,
        run: async (a, c) => ({ result: await db.tx((q) => remindFrom(q, a, c, new Date(now()))), label: 'private', outsideText: false }),
      }),
      reminders: defineAction({
        risk: 'R', returns: list({ id: T, title: T, what: T, on: T, time: T }),
        describe: 'The open reminders of the person, with their ids. Look here first when they speak of something they promised or wait for: it may only have moved, or be done.',
        args: z.strictObject({}), summary: () => 'Look at the open reminders',
        run: async (_a, c) => {
          const open = await db.tx((q) => openDates(q, c, new Date(now())))
          return { result: open.map((d) => ({ id: d.id, title: d.title, what: d.what, on: d.on, time: d.time, ...(d.state === 'told' ? { rang: true } : {}) })), label: 'private', outsideText: open.some((d) => d.fromOutside) }
        },
      }),
      change: defineAction({
        risk: 'D', planFirst: 'open', returns: all({ changed: YES, what: T, from: T, to: T }),
        describe: 'The person says that something they have a reminder of is on another day ("make it Monday"), done ("sent it") or not needed: change that reminder. Never make a second one for the same thing.',
        args: changeArgs, summary: (a) => (a.to === 'another-day' ? `Move a reminder${a.on ? ` to ${a.on}` : ''}${a.time ? ` ${a.time}` : ''}: "${a.quote}"` : `Reminder ${a.to === 'done' ? 'done' : 'not needed'}: "${a.quote}"`),
        run: async (a, c) => { const r = await db.tx((q) => changeReminder(q, a, c, new Date(now()))); return { result: r.result, label: 'private', outsideText: r.fromOutside } },
      }),
      text: defineAction({
        risk: 'D', planFirst: 'open', returns: all({ put: YES }),
        describe: 'Put a first text with a reminder that has none yet, for something the person must hand over or send by that date. It lies ready for them to check and copy; nothing is sent.',
        args: z.strictObject({ id: z.string().min(1).max(60).describe('The id from standing__reminders'), text: z.string().trim().min(10).max(8000).describe('The whole text, as the person would send it') }),
        summary: (a) => `A first text for a reminder: ${a.text.replace(/\s+/g, ' ').slice(0, 120)}`,
        run: async (a, c) => {
          const did = await db.tx(async (q) => {
            const [job] = await q<{ label: number }>(`SELECT "label" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL`, c.orgId, c.jobId, c.userId)
            return job ? putText(q, c, a.id, a.text, job.label) : 'not-lead'
          })
          if (did !== 'put') throw new NotDoneError({ 'not-lead': 'only the coworker that leads the job may do this', 'not-found': 'no open reminder has this id: take it from standing__reminders', 'there-already': 'a text lies there already: put yours in your answer' }[did])
          return { result: { put: true as const }, label: 'private', outsideText: false }
        },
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
