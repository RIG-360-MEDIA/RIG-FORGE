/**
 * Reminders: a promise said in a talk ("I will send it on Friday"), something awaited, or the whole list of dates of a
 * tender. One reminder holds many dates; each has its own state and can be moved alone. They only ring the person's own
 * bell. A draft may lie ready with it, but nothing here sends anything or starts a job.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { tell } from './notify'
import type { Person } from './passkeys'
import { appendRecord, cutText } from './record'
import { indiaDate } from './when'

export type DateState = 'open' | 'told' | 'done' | 'dropped'
export interface NewDate { on: string; time: string; what: string; daysBefore?: number | null; quote?: string | null }
export interface NewReminder { title: string; dates: readonly NewDate[]; draft?: string | null; jobId?: string | null; waitFor?: { person: string; subject: string } | null; label?: number; fromOutside?: boolean }
export interface DateView { id: string; on: string; time: string; what: string; daysBefore: number | null; quote: string | null; state: DateState; movedFrom: string | null }
export interface ReminderView { id: string; title: string; draft: string | null; jobId: string | null; waitFor: { person: string; subject: string } | null; fromOutside: boolean; next: string | null; dates: DateView[] }
export type ReminderFault = 'empty' | 'too-many-dates' | 'too-many-reminders' | 'all-in-the-past' | 'in-the-past' | 'not-a-day' | 'not-found'

export const REMINDER_LIMITS = { dates: 40, open: 50, daysBefore: 60 } as const
const INDIA = 330 * 60_000
const DAY = 86_400_000

/** The moment of an Indian day and time, or null when there is no such day. */
export function momentOf(on: string, time: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})\n([01]\d|2[0-3]):([0-5]\d)$/.exec(`${on}\n${time}`)
  const day = m ? Date.parse(`${m[1]}T00:00:00Z`) : NaN
  return Number.isNaN(day) || new Date(day).toISOString().slice(0, 10) !== m![1] ? null : new Date(day + (Number(m![2]) * 60 + Number(m![3])) * 60_000 - INDIA)
}
/** Some days before, if that is still to come; else at its own time. */
function nextRing(at: Date, daysBefore: number | null, now: Date): Date | null {
  const early = daysBefore ? new Date(at.getTime() - daysBefore * DAY) : null
  return early && early > now ? early : at > now ? at : null
}

export async function makeReminder(q: Query, who: Person, r: NewReminder, now: Date): Promise<{ ok: true; id: string } | { ok: false; why: ReminderFault }> {
  const title = r.title.replace(/\s+/g, ' ').trim()
  const dates = r.dates.map((d) => ({ ...d, what: d.what.replace(/\s+/g, ' ').trim() || title, at: momentOf(d.on, d.time), before: d.daysBefore ? Math.min(Math.max(Math.trunc(d.daysBefore), 0), REMINDER_LIMITS.daysBefore) || null : null }))
  if (title === '' || dates.length === 0) return { ok: false, why: 'empty' }
  if (dates.length > REMINDER_LIMITS.dates) return { ok: false, why: 'too-many-dates' }
  if (dates.some((d) => d.at === null)) return { ok: false, why: 'not-a-day' }
  if (dates.every((d) => d.at! <= now)) return { ok: false, why: 'all-in-the-past' }
  await q(`SELECT pg_advisory_xact_lock(7243, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
  // Asked twice for the same, it stays one reminder.
  const same = await q<{ id: string; dates: string[] }>(`SELECT r."id", array_agg(d."on" || ' ' || d."time" || ' ' || d."what") AS "dates" FROM "CoworkerReminder" r JOIN "CoworkerReminderDate" d ON d."reminderId" = r."id" AND d."state" = 'open' WHERE r."organizationId" = $1 AND r."userId" = $2 AND lower(r."title") = lower($3) GROUP BY r."id"`, who.orgId, who.userId, cutText(title, 160))
  const wanted = dates.filter((d) => d.at! > now).map((d) => `${d.on} ${d.time} ${cutText(d.what, 200)}`)
  const had = same.find((s) => s.dates.length === wanted.length && wanted.every((d) => s.dates.includes(d)))
  if (had) return { ok: true, id: had.id }
  const open = await q(`SELECT 1 AS x FROM "CoworkerReminder" r WHERE r."organizationId" = $1 AND r."userId" = $2 AND EXISTS (SELECT 1 FROM "CoworkerReminderDate" d WHERE d."reminderId" = r."id" AND d."state" = 'open')`, who.orgId, who.userId)
  if (open.length >= REMINDER_LIMITS.open) return { ok: false, why: 'too-many-reminders' }
  const id = randomUUID()
  await q(`INSERT INTO "CoworkerReminder" ("id","organizationId","userId","title","draft","jobId","waitPerson","waitSubject","label","fromOutside","createdAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::smallint,$10::boolean,$11::timestamptz)`,
    id, who.orgId, who.userId, cutText(title, 160), r.draft?.trim().slice(0, 8000) || null, r.jobId ?? null, r.waitFor?.person ?? null, r.waitFor?.subject ?? null, r.label ?? 0, r.fromOutside ?? false, now.toISOString())
  for (const d of dates) {
    const ring = nextRing(d.at!, d.before, now)
    await q(`INSERT INTO "CoworkerReminderDate" ("id","reminderId","organizationId","userId","what","on","time","daysBefore","quote","state","ringAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8::smallint,$9,$10,$11::timestamptz)`,
      randomUUID(), id, who.orgId, who.userId, cutText(d.what, 200), d.on, d.time, d.before, d.quote?.slice(0, 500) ?? null, ring ? 'open' : 'told', ring?.toISOString() ?? null)
  }
  await appendRecord(q, { orgId: who.orgId, event: 'reminder-made', jobId: r.jobId ?? null, actorId: who.userId, summary: `own reminder, ${dates.length} dates` }, now)
  return { ok: true, id }
}

export async function reminders(q: Query, who: Person): Promise<ReminderView[]> {
  const rows = await q<{ id: string; title: string; draft: string | null; jobId: string | null; waitPerson: string | null; waitSubject: string | null; fromOutside: boolean }>(`SELECT * FROM "CoworkerReminder" WHERE "organizationId" = $1 AND "userId" = $2 ORDER BY "createdAt" DESC, "id" LIMIT 200`, who.orgId, who.userId)
  const dates = await q<DateView & { reminderId: string }>(`SELECT "id","reminderId","on","time","what","daysBefore","quote","state","movedFrom" FROM "CoworkerReminderDate" WHERE "organizationId" = $1 AND "userId" = $2 ORDER BY "on", "time", "id"`, who.orgId, who.userId)
  return rows.map((r) => {
    const its = dates.filter((d) => d.reminderId === r.id).map(({ reminderId: _of, ...d }) => d)
    const next = its.find((d) => d.state === 'open')
    return { id: r.id, title: r.title, draft: r.draft, jobId: r.jobId, waitFor: r.waitPerson && r.waitSubject ? { person: r.waitPerson, subject: r.waitSubject } : null, fromOutside: r.fromOutside, next: next ? `${next.on} ${next.time}` : null, dates: its }
  })
}

/** Only this one date moves; the others stay as they are. */
export async function moveDate(q: Query, who: Person, dateId: string, on: string, time: string, now: Date): Promise<'moved' | ReminderFault> {
  const at = momentOf(on, time)
  if (!at) return 'not-a-day'
  if (at <= now) return 'in-the-past'
  const [d] = await q<{ on: string; time: string; daysBefore: number | null }>(`SELECT "on","time","daysBefore" FROM "CoworkerReminderDate" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 FOR UPDATE`, dateId, who.orgId, who.userId)
  if (!d) return 'not-found'
  await q(`UPDATE "CoworkerReminderDate" SET "on" = $2, "time" = $3, "movedFrom" = $4, "state" = 'open', "ringAt" = $5::timestamptz WHERE "id" = $1`, dateId, on, time, `${d.on} ${d.time}`, nextRing(at, d.daysBefore, now)!.toISOString())
  return 'moved'
}

/** The person ticks a date, drops it, or takes that back. */
export async function markDate(q: Query, who: Person, dateId: string, state: 'open' | 'done' | 'dropped', now: Date): Promise<boolean> {
  const [d] = await q<{ on: string; time: string; daysBefore: number | null }>(`SELECT "on","time","daysBefore" FROM "CoworkerReminderDate" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 FOR UPDATE`, dateId, who.orgId, who.userId)
  if (!d) return false
  const ring = state === 'open' ? nextRing(momentOf(d.on, d.time)!, d.daysBefore, now) : null
  await q(`UPDATE "CoworkerReminderDate" SET "state" = $2, "ringAt" = $3::timestamptz WHERE "id" = $1`, dateId, state === 'open' && !ring ? 'told' : state, ring?.toISOString() ?? null)
  return true
}

export async function dropReminder(q: Query, who: Person, id: string): Promise<boolean> {
  return (await q(`DELETE FROM "CoworkerReminder" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 RETURNING "id"`, id, who.orgId, who.userId)).length === 1
}

const LINK = '/dashboard/coworkers?reminders=1'
/**
 * The worker calls this often. All that is due for one person goes into one note, and a new one takes the place of the
 * last while that is unread: never a row of bells.
 */
export async function ringDue(db: CoworkerDb, now: Date, stillHere?: (q: Query, orgId: string, userId: string) => Promise<boolean>): Promise<number> {
  let rung = 0
  const busy: string[] = []
  for (let n = 0; n < 500; n++) {
    // It only says what it did: when it clashed with another it is run once more, and must not count twice.
    const did = await db.tx(async (q): Promise<'nobody' | 'rung' | 'nothing' | { busy: string }> => {
      const [first] = await q<{ organizationId: string; userId: string }>(`SELECT "organizationId","userId" FROM "CoworkerReminderDate" WHERE "ringAt" <= $1::timestamptz AND NOT ("organizationId" || E'\\n' || "userId") = ANY($2::text[]) ORDER BY "ringAt", "id" LIMIT 1`, now.toISOString(), busy)
      if (!first) return 'nobody'
      const who: Person = { orgId: first.organizationId, userId: first.userId }
      // One worker for one person, or two of them would share the list and ring twice.
      const key = `${who.orgId}\n${who.userId}`
      const [mine] = await q<{ ok: boolean }>(`SELECT pg_try_advisory_xact_lock(7247, hashtext($1)) AS "ok"`, key)
      if (!mine!.ok) return { busy: key }
      const due = await q<{ id: string; on: string; time: string }>(`SELECT "id","on","time" FROM "CoworkerReminderDate" WHERE "organizationId" = $1 AND "userId" = $2 AND "ringAt" <= $3::timestamptz FOR UPDATE`, who.orgId, who.userId, now.toISOString())
      if (due.length === 0) return 'nothing'
      for (const d of due) {
        const at = momentOf(d.on, d.time)!
        // The early bell has rung; the one on the day is still to come.
        const later = at > now
        await q(`UPDATE "CoworkerReminderDate" SET "ringAt" = $2::timestamptz, "state" = $3, "rungAt" = $4::timestamptz WHERE "id" = $1`, d.id, later ? at.toISOString() : null, later ? 'open' : 'told', now.toISOString())
      }
      if (stillHere && !(await stillHere(q, who.orgId, who.userId))) return 'nothing'
      // Those of earlier today that nobody has seen yet stay on the note.
      const seen = (await q(`SELECT 1 AS x FROM "Notification" WHERE "organizationId" = $1 AND "userId" = $2 AND "linkTo" = $3 AND NOT "read"`, who.orgId, who.userId, LINK)).length === 0
      const lines = await q<{ on: string; time: string; what: string; title: string; draft: boolean }>(
        `SELECT d."on", d."time", d."what", r."title", r."draft" IS NOT NULL AS "draft" FROM "CoworkerReminderDate" d JOIN "CoworkerReminder" r ON r."id" = d."reminderId"
         WHERE d."organizationId" = $1 AND d."userId" = $2 AND d."state" IN ('open','told') AND (d."rungAt" = $3::timestamptz OR ($4::boolean AND d."rungAt" > $5::timestamptz)) ORDER BY d."on", d."time", d."id"`, who.orgId, who.userId, now.toISOString(), !seen, new Date(now.getTime() - DAY).toISOString())
      const today = indiaDate(now.getTime())
      const say = lines.slice(0, 4).map((l) => {
        const left = Math.round((Date.parse(l.on) - Date.parse(today)) / DAY)
        const when = left > 1 ? `in ${left} days` : left === 1 ? 'tomorrow' : left === 0 ? `today, ${l.time}` : `was on ${l.on}`
        return `${cutText(l.what === l.title ? l.what : `${l.what} (${l.title})`, 110)}: ${when}${l.draft ? '. A draft is ready' : ''}`
      })
      if (lines.length > 0) await tell(q, who, { title: lines.length === 1 ? 'A reminder' : `${lines.length} reminders`, body: [...say, ...(lines.length > 4 ? [`and ${lines.length - 4} more`] : [])].join('\n'), link: LINK }, now)
      return 'rung'
    })
    if (did === 'nobody') break
    if (did === 'rung') rung += 1
    else if (did !== 'nothing') busy.push(did.busy)
  }
  return rung
}

/** For the mail part: what this person waits for. Sender and subject must both fit, and the mail must be newer. */
export function waitingFor(q: Query, who: Person): Promise<Array<{ id: string; person: string; subject: string; since: Date }>> {
  return q(`SELECT r."id", r."waitPerson" AS "person", r."waitSubject" AS "subject", r."createdAt" AS "since" FROM "CoworkerReminder" r WHERE r."organizationId" = $1 AND r."userId" = $2 AND r."waitPerson" IS NOT NULL AND EXISTS (SELECT 1 FROM "CoworkerReminderDate" d WHERE d."reminderId" = r."id" AND d."state" IN ('open','told')) ORDER BY r."createdAt", r."id"`, who.orgId, who.userId)
}
