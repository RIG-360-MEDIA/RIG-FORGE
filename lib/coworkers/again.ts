/**
 * "I will look again on Thursday": the coworker comes back to the same talk by itself, with all it knows. Between one
 * minute and 90 days from now, five open at a time and twenty a day for one person. It gets no new rights by it.
 * And "try again" for a job that failed for our reasons: it goes on where it broke, and nothing that was done is done twice.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { keepTimes } from './keep'
import { tell } from './notify'
import { isOff } from './off'
import type { Person } from './passkeys'
import { appendRecord, cutText } from './record'
import { OPEN } from './start'
import { FINISHED } from './wake'
import { asData, stamp } from './words'

const MINUTE = 60_000
const DAY = 86_400_000
export const AGAIN_LIMITS = { soonest: MINUTE, latest: 90 * DAY, open: 5, perDay: 20 } as const
const TRY_LATER_MS = 10 * MINUTE
const MORE_STEPS = 100
const INDIA = 330 * MINUTE

export type AgainFault = 'too-soon' | 'too-late' | 'talk-is-gone-by-then' | 'cannot-read-the-time' | 'five-are-open' | 'twenty-today' | 'no-such-job'

/** `2027-01-07 09:00` in Indian time, or minutes from now. */
export function readWhen(when: string, now: Date): Date | null {
  const mins = /^\s*(\d{1,5})\s*$/.exec(when)
  if (mins) return new Date(now.getTime() + Number(mins[1]) * MINUTE)
  const m = /^\s*(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d)\s*$/.exec(when)
  if (!m) return null
  const day = Date.parse(`${m[1]}T00:00:00Z`)
  if (Number.isNaN(day) || new Date(day).toISOString().slice(0, 10) !== m[1]) return null
  return new Date(day + (Number(m[2]) * 60 + Number(m[3])) * MINUTE - INDIA)
}

export async function lookAgain(q: Query, who: Person, jobId: string, when: string, why: string, now: Date): Promise<{ ok: true; id: string; at: Date } | { ok: false; why: AgainFault }> {
  const at = readWhen(when, now)
  if (!at) return { ok: false, why: 'cannot-read-the-time' }
  const wait = at.getTime() - now.getTime()
  if (wait < AGAIN_LIMITS.soonest) return { ok: false, why: 'too-soon' }
  if (wait > AGAIN_LIMITS.latest) return { ok: false, why: 'too-late' }
  if (wait > (await keptDays(q, who.orgId)) * DAY) return { ok: false, why: 'talk-is-gone-by-then' }
  await q(`SELECT pg_advisory_xact_lock(7242, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
  const [job] = await q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL`, who.orgId, jobId, who.userId)
  if (!job) return { ok: false, why: 'no-such-job' }
  const [n] = await q<{ open: number; today: number }>(
    `SELECT count(*) FILTER (WHERE "status" = 'open' AND "on" IS NULL)::int AS "open", count(*) FILTER (WHERE "createdAt" > $3::timestamptz)::int AS "today" FROM "CoworkerAgain" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId, new Date(now.getTime() - DAY).toISOString())
  if (n!.open >= AGAIN_LIMITS.open) return { ok: false, why: 'five-are-open' }
  if (n!.today >= AGAIN_LIMITS.perDay) return { ok: false, why: 'twenty-today' }
  const id = randomUUID()
  await q(`INSERT INTO "CoworkerAgain" ("id","organizationId","userId","jobId","why","at","createdAt") VALUES ($1,$2,$3,$4,$5,$6::timestamptz,$7::timestamptz)`, id, who.orgId, who.userId, jobId, why, at.toISOString(), now.toISOString())
  return { ok: true, id, at }
}

/** The firm keeps a talk, and its steps, only so long. A talk without its steps would do everything a second time. */
export async function keptDays(q: Query, orgId: string): Promise<number> {
  const t = await keepTimes(q, orgId)
  return Math.min(t.stepDays, t.talkDays ?? t.stepDays) - 1
}

export interface AgainView { id: string; jobId: string; goal: string; why: string; at: Date; /** What it waits for until then. null: only for the time. */ on: string | null; project: string | null; /** Whose answer, and about what. */ from: string | null; about: string | null }
export function openAgain(q: Query, who: Person): Promise<AgainView[]> {
  return q(`SELECT a."id", a."jobId", j."goal", a."why", a."at", a."on", p."name" AS "project", w."name" AS "from", w."about" FROM "CoworkerAgain" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
     LEFT JOIN "Project" p ON p."organizationId" = a."organizationId" AND p."id" = a."projectId" LEFT JOIN "CoworkerReplyWait" w ON w."id" = a."waitId" AND w."organizationId" = a."organizationId" AND w."userId" = a."userId" WHERE a."organizationId" = $1 AND a."userId" = $2 AND a."status" = 'open' ORDER BY a."at", a."id"`, who.orgId, who.userId)
}
export async function dropAgain(q: Query, who: Person, id: string): Promise<boolean> {
  return (await q(`UPDATE "CoworkerAgain" SET "status" = 'dropped' WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "status" = 'open' RETURNING "id"`, id, who.orgId, who.userId)).length === 1
}

export type StillHere = (q: Query, orgId: string, userId: string) => Promise<boolean>
interface Sleeps { organizationId: string; userId: string; jobId: string }
/** `never`: the person stopped the job, or is gone. `later`: it is still at work, its person has twenty jobs open, or the big stop is on. */
export async function mayComeBack(q: Query, a: Sleeps, now: Date, stillHere?: StillHere): Promise<'now' | 'later' | 'never'> {
  const [job] = await q<{ status: string; coworkerId: string; goal: string; stepsGone: boolean }>(`SELECT "status","coworkerId","goal","stepsGoneAt" IS NOT NULL AS "stepsGone" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 FOR UPDATE`, a.organizationId, a.jobId, a.userId)
  if (!job || job.status === 'stopped' || (stillHere && !(await stillHere(q, a.organizationId, a.userId)))) return 'never'
  // Its steps are over their time. It is not done a second time, and its person hears of it.
  if (job.stepsGone) {
    await tell(q, { orgId: a.organizationId, userId: a.userId }, { title: 'It is time to look again', body: `An old talk wanted to go on, but its steps were over their time and are deleted. Start a new one if you still need it: ${cutText(job.goal, 160)}`, link: `/dashboard/coworkers?job=${a.jobId}` }, now)
    return 'never'
  }
  const open = await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND "status" = ANY($3::text[]) LIMIT 20`, a.organizationId, a.userId, OPEN)
  return !FINISHED.includes(job.status) || open.length >= 20 || (await isOff(q, a.organizationId, job.coworkerId, a.userId)) ? 'later' : 'now'
}
/** The text stands in the talk as Forge's own, not as the person's words, and the job goes on with it. */
export async function comeBack(q: Query, a: Sleeps, text: string, now: Date): Promise<void> {
  await q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt","news") VALUES ($1,$2,$3,'news',$4,NULL,$5::timestamptz,$6::jsonb)`, randomUUID(), a.organizationId, a.jobId, text, now.toISOString(), JSON.stringify({ step: null, state: 'done' }))
  await reopen(q, a.organizationId, a.jobId, now)
}

/** The worker calls this often. A look whose job is still at work, or whose person has twenty jobs open, waits a little. */
export async function wakeDue(db: CoworkerDb, now: Date, stillHere?: StillHere): Promise<number> {
  let woken = 0
  for (let n = 0; n < 100; n++) {
    const did = await db.tx(async (q): Promise<boolean | null> => {
      const [a] = await q<{ id: string; organizationId: string; userId: string; jobId: string; why: string; at: Date; createdAt: Date }>(`SELECT * FROM "CoworkerAgain" WHERE "status" = 'open' AND "on" IS NULL AND "at" <= $1::timestamptz ORDER BY "at", "id" LIMIT 1 FOR UPDATE SKIP LOCKED`, now.toISOString())
      if (!a) return null
      const end = (status: 'done' | 'dropped') => q(`UPDATE "CoworkerAgain" SET "status" = $2 WHERE "id" = $1`, a.id, status)
      const may = await mayComeBack(q, a, now, stillHere)
      if (may === 'never') { await end('dropped'); return false }
      if (may === 'later') {
        await q(`UPDATE "CoworkerAgain" SET "at" = $2::timestamptz WHERE "id" = $1`, a.id, new Date(now.getTime() + TRY_LATER_MS).toISOString())
        return false
      }
      await end('done')
      await comeBack(q, a, `It is time to look again, as you wanted on ${stamp(a.createdAt)}. Your reason:\n${asData(a.why)}\nLook now. Then write only what changed since your last answer. If nothing changed, say that in one line.`, now)
      await appendRecord(q, { orgId: a.organizationId, event: 'looks-again', jobId: a.jobId, actorId: 'forge', summary: cutText(a.why, 200) }, now)
      return true
    })
    if (did === null) break
    if (did) woken += 1
  }
  return woken
}

const reopen = (q: Query, orgId: string, jobId: string, now: Date): Promise<unknown> => q(
  `UPDATE "CoworkerJob" SET "status" = 'queued', "statusReason" = NULL, "answer" = NULL, "outcome" = NULL, "handOn" = NULL, "seenAt" = NULL, "deadlineAt" = $3::timestamptz, "maxSteps" = "steps" + $4::int, "updatedAt" = $5::timestamptz,
     "idleRuns" = 0, "shownBy" = NULL, "awaySince" = NULL, "awayTries" = 0, "notBefore" = NULL WHERE "organizationId" = $1 AND "id" = $2`,
  orgId, jobId, new Date(now.getTime() + 7 * DAY).toISOString(), MORE_STEPS, now.toISOString())

/**
 * The person presses "Try again" on a job that failed. Everything it did is stored step by step, so it goes on from
 * there: a mail that was sent is not sent again. Not for a job that was stopped: that was the person, or it was stuck.
 */
export async function tryAgain(db: CoworkerDb, who: Person, jobId: string, now = new Date()): Promise<'started' | 'not-failed' | 'too-many-jobs' | 'not-found'> {
  return db.tx(async (q) => {
    await q(`SELECT pg_advisory_xact_lock(7205, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
    const [job] = await q<{ status: string }>(`SELECT "status" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL FOR UPDATE`, who.orgId, jobId, who.userId)
    if (!job) return 'not-found'
    if (job.status !== 'failed') return 'not-failed'
    if ((await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND "status" = ANY($3::text[]) LIMIT 20`, who.orgId, who.userId, OPEN)).length >= 20) return 'too-many-jobs'
    await reopen(q, who.orgId, jobId, now)
    await appendRecord(q, { orgId: who.orgId, event: 'tried-again', jobId, actorId: who.userId, summary: 'the person started it again' }, now)
    return 'started'
  })
}
