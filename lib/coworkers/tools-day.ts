/**
 * The morning brief (OD5): one reading, made in code. What needs the person, what can wait, the calendar, tasks due, and
 * jobs that wait for a yes. Each part is read by itself: one that fails or hangs becomes a line under "not checked", and
 * the rest still comes. Counts and limits are written here, not by the model.
 */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { Desk } from './desk'
import { all, ANY, list, T } from './gives'
import type { GoogleDoor } from './google'
import { inTime } from './in-time'
import { LIST_MAX } from './look-back'
import { clashLines, daysOf, timesNamed, type Booked } from './mail-clash'
import type { Sortable } from './mail-sort'
import { outside, rows } from './tools-google-kit'
import { lineOf, plural, sortNew, type AskModel } from './tools-mail-sort'
import { defineAction, NotDoneError, type ToolContext, type ToolDef } from './tools'
import { atIn, dayInWords, goodZone, INDIA, inZone, plusDays } from './zones'

export interface PartFound { /** The parts of the answer this one fills. */ fields: Record<string, unknown[]>; notes?: string[] }
/** One thing the brief looks at. `ms`: how long it may take. */
export interface BriefPart { name: string; ms?: number; read: (c: ToolContext, at: { now: number; zone: string }) => Promise<PartFound> }
export interface DayConfig { google: GoogleDoor; db: CoworkerDb; ask: AskModel | null; now?: () => number; more?: readonly BriefPart[]; /** Shorter in tests. */ waitMs?: number; mailMs?: number }

const WAIT = 15_000
/** The whole tool has two minutes. */
const MAIL_WAIT = 100_000
const MOST_WAITING = 20
const MOST_TASKS = 30
/** So many days of the calendar are read for times that stand in emails, and so many lines are shown. */
const CLASH_DAYS = 6
const MOST_CLASHES = 5

/** Said in words of our own: a fault may hold text from outside. */
function whyNot(name: string, e: unknown): string {
  const why = e instanceof NotDoneError ? e.message : ''
  if (/not-connected/.test(why)) return `${name}: not connected, so it was not looked at.`
  if (/^microsoft-connect-again/.test(why)) return `${name}: your sign-in to Microsoft has ended, so it was not looked at. Sign in again under Settings, Devices.`
  if (/^microsoft-does-not-allow/.test(why)) return `${name}: Microsoft does not allow Forge to read it.`
  if (/does-not-allow|not-allowed/.test(why)) return `${name}: Google does not allow Forge to read it. Connect Google again.`
  return `${name}: could not be read just now.`
}

/** Times in the emails that need the person, held against the calendar. When Google does not give it, that is said. */
async function mailAgainstCalendar(cfg: DayConfig, c: ToolContext, mails: readonly Sortable[], { now, zone }: { now: number; zone: string }): Promise<string[]> {
  const found = mails.map((mail) => ({ mail, times: timesNamed(mail, now, zone) })).filter((f) => f.times.length > 0)
  if (found.length === 0) return []
  try {
    const days = await inTime(Promise.all(daysOf(found, zone).slice(0, CLASH_DAYS).map((d) => cfg.google.calendar.list(c, { ...d, words: null }))), cfg.waitMs ?? WAIT)
    const me = await cfg.google.mail.me(c).catch(() => '')
    const events = days.flatMap((d) => rows(d)).filter((e) => String(e.start).includes('T') && !rows(e.attendees).some((a) => me !== '' && String(a.email).toLowerCase() === me && a.status === 'declined'))
    const booked = events.map((e): Booked => ({ title: String(e.title), from: Date.parse(String(e.start)), to: Date.parse(String(e.end)), guests: rows(e.attendees).map((a) => String(a.email).toLowerCase()).filter((a) => a !== me) }))
    return clashLines(found, booked, zone).slice(0, MOST_CLASHES)
  } catch {
    return ['Some emails name a day and a time. They could not be held against your calendar just now.']
  }
}

const mailPart = (cfg: DayConfig, hours: number): BriefPart => ({
  name: 'New emails', ms: cfg.mailMs ?? MAIL_WAIT,
  read: async (c, at) => {
    const r = await sortNew(cfg.google, cfg.db, cfg.ask, c, { since: new Date(at.now - hours * 3_600_000), now: cfg.now ?? Date.now, forMs: (cfg.mailMs ?? MAIL_WAIT) * 0.7 })
    const wait = r.sorted.filter((s) => s.sort === 'can-wait')
    const needs = new Set(r.sorted.filter((s) => s.sort === 'needs-you').map((s) => s.id))
    const clashes = await mailAgainstCalendar(cfg, c, r.mails.filter((m) => needs.has(m.id)), at)
    return {
      fields: { needsYou: r.sorted.filter((s) => s.sort === 'needs-you').map(lineOf), canWait: wait.slice(0, MOST_WAITING).map(lineOf) },
      notes: [...(r.total === 0 ? [`No new emails in the last ${hours} hours.`] : []), ...clashes, ...r.notes, ...(wait.length > MOST_WAITING ? [`${wait.length} emails can wait. ${MOST_WAITING} of them are listed.`] : [])],
    }
  },
})

interface Event { title: string; from: number; to: number; whole: boolean; day: 'today' | 'tomorrow'; time: string; place: string | null; open: boolean }
const calendarPart = (cfg: DayConfig): BriefPart => ({
  name: 'Calendar',
  read: async (c, { now, zone }) => {
    const today = inZone(now, zone).date
    const [start, middle, end] = [0, 1, 2].map((n) => atIn(plusDays(today, n), '00:00', zone)) as [number, number, number]
    const got = rows(await cfg.google.calendar.list(c, { from: new Date(start).toISOString(), to: new Date(end).toISOString(), words: null }))
    const me = await cfg.google.mail.me(c).catch(() => '')
    const events = got.map((e): Event => {
      const whole = !String(e.start).includes('T')
      const [from, to] = whole ? [atIn(String(e.start), '00:00', zone), atIn(String(e.end), '00:00', zone)] : [Date.parse(String(e.start)), Date.parse(String(e.end))]
      return {
        title: String(e.title), from, to, whole, day: from < middle ? 'today' : 'tomorrow', time: whole ? 'all day' : `${inZone(from, zone).time} to ${inZone(to, zone).time}`, place: typeof e.location === 'string' ? e.location : null,
        open: rows(e.attendees).some((a) => me !== '' && String(a.email).toLowerCase() === me && a.status === 'needsAction'),
      }
    }).filter((e) => e.to > now)
    const timed = events.filter((e) => !e.whole)
    const clash = timed.flatMap((a, i) => timed.slice(i + 1).filter((b) => b.from < a.to && a.from < b.to).map((b) => `Two at the same time ${a.day}: "${a.title}" (${a.time}) and "${b.title}" (${b.time}).`))
    return {
      fields: { calendar: events.map((e) => ({ day: e.day, time: e.time, title: e.title, ...(e.place ? { place: e.place } : {}), ...(e.open ? { open: 'You have not answered this invitation.' } : {}) })) },
      notes: [...(events.length === 0 ? ['Nothing more in the calendar today and tomorrow.'] : []), ...clash.slice(0, 5), ...(got.length >= LIST_MAX.events ? [`Only the first ${LIST_MAX.events} events were looked at.`] : [])],
    }
  },
})

/** The person's own tasks and those they check. Of a project they lead, only how many are late. */
const taskPart = (cfg: DayConfig): BriefPart => ({
  name: 'Tasks',
  read: async (c, { now, zone }) => cfg.db.tx(async (q) => {
    const today = inZone(now, zone).date
    const open = `t."organizationId" = $1 AND p."organizationId" = $1 AND t."isActive" AND p."isActive" AND t."status"::text <> 'DONE'`
    const found = await q<{ title: string; project: string; due: string; left: number; mine: boolean }>(
      `SELECT t."title", p."name" AS "project", to_char(t."dueDate", 'YYYY-MM-DD') AS "due", (t."dueDate"::date - $3::date)::int AS "left", COALESCE(t."assigneeId" = $2, false) AS "mine"
       FROM "Task" t JOIN "Project" p ON p."id" = t."projectId" WHERE ${open} AND (t."assigneeId" = $2 OR t."checkerId" = $2) AND t."dueDate"::date <= $3::date + 3 ORDER BY t."dueDate", t."id" LIMIT ${MOST_TASKS + 1}`, c.orgId, c.userId, today)
    const [lead] = await q<{ n: number }>(`SELECT count(*)::int AS "n" FROM "Task" t JOIN "Project" p ON p."id" = t."projectId" WHERE ${open} AND p."leadId" = $2 AND t."assigneeId" IS DISTINCT FROM $2 AND t."dueDate"::date < $3::date`, c.orgId, c.userId, today)
    const when = (left: number): string => (left < 0 ? `${plural(-left, 'day')} late` : left === 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`)
    return {
      fields: { tasks: found.slice(0, MOST_TASKS).map((t) => ({ title: t.title, project: t.project, due: `${dayInWords(t.due)}, ${when(t.left)}`, ...(t.mine ? {} : { yours: 'You check this one.' }) })) },
      notes: [...(found.length === 0 ? ['No task of yours is due in the next 3 days.'] : []), ...(found.length > MOST_TASKS ? [`Only the first ${MOST_TASKS} tasks are listed.`] : []), ...(lead && lead.n > 0 ? [`${plural(lead.n, 'task')} of others in projects you lead ${lead.n === 1 ? 'is' : 'are'} late.`] : [])],
    }
  }),
})

const waitingPart = (cfg: DayConfig): BriefPart => ({
  name: 'Jobs waiting for you',
  read: async (c) => {
    const w = (await new Desk({ db: cfg.db, now: cfg.now }).waiting(c)).filter((a) => a.jobId !== c.jobId)
    return { fields: { waitingForYes: w.slice(0, MOST_WAITING).map((a) => ({ what: a.what, job: a.goal.replace(/\s+/g, ' ').slice(0, 120), coworker: a.coworker })) }, notes: w.length > MOST_WAITING ? [`${w.length} things wait for your yes. ${MOST_WAITING} are listed.`] : [] }
  },
})

export function dayTools(cfg: DayConfig): ToolDef[] {
  return [{
    id: 'day', name: 'Morning brief', about: 'morning brief: new emails, calendar, tasks due, what waits for a yes',
    actions: {
      brief: defineAction({
        returns: all({ day: T, notChecked: z.array(T), notes: z.array(T), needsYou: list({ subject: T, why: T }), calendar: list({ day: T, time: T, title: T }), tasks: list({ title: T, due: T }), waitingForYes: list({ what: T }), canWait: z.array(ANY) }),
        risk: 'R', describe: 'Everything for the start of a day in one reading. Give it to the person in this order and shorten nothing away: every line of `notChecked` and `notes` too. Add at most one sentence of your own.',
        args: z.strictObject({ hours: z.number().int().min(1).max(96).describe('How far back to look for new emails, such as 24, or 72 on a Monday') }), summary: () => 'Make your morning brief',
        run: async (a, c) => {
          const now = (cfg.now ?? Date.now)()
          const zone = goodZone(await inTime(cfg.google.calendar.zone(c), cfg.waitMs ?? WAIT).catch(() => INDIA))
          const parts = [mailPart(cfg, a.hours), calendarPart(cfg), taskPart(cfg), waitingPart(cfg), ...(cfg.more ?? [])]
          const read = await Promise.all(parts.map((p) => inTime((async () => p.read(c, { now, zone }))(), p.ms ?? cfg.waitMs ?? WAIT).then((r) => ({ ok: r }), (e: unknown) => ({ no: whyNot(p.name, e) }))))
          const found = read.flatMap((r) => ('ok' in r ? [r.ok] : []))
          const fields: Record<string, unknown[]> = Object.assign({ needsYou: [], calendar: [], tasks: [], waitingForYes: [] }, ...found.map((f) => f.fields))
          const { canWait = [], ...first } = fields
          return outside({ day: dayInWords(inZone(now, zone).date), notChecked: read.flatMap((r) => ('no' in r ? [r.no] : [])), notes: found.flatMap((f) => f.notes ?? []), ...first, canWait })
        },
      }),
    },
  }]
}
