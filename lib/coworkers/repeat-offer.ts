/**
 * People do not find the page for repeating jobs by themselves. Two quiet hints, both by code: under a job that went well,
 * one line "Do this again by itself?", once for each kind of work; and one card when the same thing was asked on the same
 * weekday in three different weeks. Nothing is made before the person presses.
 */
import type { CoworkerDb, Query } from './db'
import { makeOffer, type Taker } from './offers'
import type { Person } from './passkeys'
import { cutText } from './record'
import { valuesIn } from './repeat-values'
import { weekdayOf } from './say-when'
import { Schedules } from './schedules'
import { sameKind } from './skill-learn'
import { indiaDate } from './when'

const DAY = 86_400_000
const REAL_STEPS = 2
/** What a person asked for themself, in their own words. */
const ASKED = `"parentJobId" IS NULL AND "scheduleId" IS NULL AND "mode" IS NULL AND "standing" IS NULL`
interface Asked { id: string; goal: string; coworkerId: string; modelId: string; projectId: string | null; createdAt: Date }

const repeatsAlready = async (q: Query, who: Person, goal: string): Promise<boolean> =>
  (await q<{ goal: string }>(`SELECT "goal" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = 'job'`, who.orgId, who.userId)).some((s) => sameKind(s.goal, goal))

/** The page asks when it shows a finished job. True once for each person, coworker and kind of work; for the same job it stays true. */
export async function mayOfferRepeat(q: Query, who: Person, jobId: string, now: Date): Promise<boolean> {
  const [j] = await q<Asked & { repeatShownAt: Date | null }>(`SELECT * FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "status" = 'done' AND "outcome" IS DISTINCT FROM 'partly' AND ${ASKED} FOR UPDATE`, who.orgId, who.userId, jobId)
  if (!j) return false
  if (j.repeatShownAt) return true
  const [steps] = await q<{ n: number }>(`SELECT count(*)::int AS "n" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'done' AND "tool" NOT IN ('plan','results','person')`, who.orgId, jobId)
  if (steps!.n < REAL_STEPS || onlyOnce(j.goal, j.createdAt) || (await repeatsAlready(q, who, j.goal))) return false
  await q(`SELECT pg_advisory_xact_lock(7249, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
  const shown = await q<{ goal: string }>(`SELECT "goal" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "coworkerId" = $3 AND "repeatShownAt" IS NOT NULL ORDER BY "repeatShownAt" DESC LIMIT 300`, who.orgId, who.userId, j.coworkerId)
  if (shown.some((s) => sameKind(s.goal, j.goal))) return false
  await q(`UPDATE "CoworkerJob" SET "repeatShownAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, jobId, now.toISOString())
  return true
}

/** A date, an amount, a number or an address belongs to that one time. "The Friday report" is right every Friday. */
export const onlyOnce = (goal: string, said: Date): boolean => valuesIn(goal, said, { projects: [], people: [] }).some((v) => v.kind === 'amount' || v.kind === 'number' || v.kind === 'address' || (v.kind === 'date' && !/^\p{L}+day$|^[\p{L}\p{M}]+(?:वार|var|vaar)$/iu.test(v.was.trim())))

const TIMES = 3
const WEEKS = 4
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const clock = (at: Date): number => { const m = Math.floor((at.getTime() + 330 * 60_000) / 60_000) % 1440; return m }

/** Pure: the weekday and time at which it is asked again and again, or null. `rows`: the same kind of request, newest first. */
export function habit(rows: ReadonlyArray<Pick<Asked, 'createdAt'>>): { weekday: number; time: string } | null {
  const newest = rows[0]
  if (!newest) return null
  const weekday = weekdayOf(indiaDate(newest.createdAt.getTime()))
  const seen = new Map<string, Date>()
  for (const r of rows) { const day = indiaDate(r.createdAt.getTime()); if (weekdayOf(day) === weekday && !seen.has(day)) seen.set(day, r.createdAt) }
  if (seen.size < TIMES) return null
  // A little before they usually ask, so that it is there when they want it.
  const usual = [...seen.values()].map(clock).sort((a, b) => a - b)[Math.floor(seen.size / 2)]!
  const at = Math.max(0, Math.floor((usual - 1) / 30) * 30)
  return { weekday, time: `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}` }
}

/** For the worker, once an hour: at most one such card before a person. How many were made. */
export async function offerHabits(db: CoworkerDb, now: Date, stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>): Promise<number> {
  const people = await db.tx((q) => q<Person>(`SELECT DISTINCT "organizationId" AS "orgId", "userId" FROM "CoworkerJob" WHERE ${ASKED} AND "createdAt" > $1::timestamptz LIMIT 2000`, new Date(now.getTime() - DAY).toISOString()))
  let made = 0
  for (const who of people) if (await db.tx(async (q) => (await stillHere(q, who.orgId, who.userId)) && habitOf(q, who, now))) made += 1
  return made
}

async function habitOf(q: Query, who: Person, now: Date): Promise<boolean> {
  if ((await q(`SELECT 1 AS x FROM "CoworkerOffer" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = 'repeat' AND "status" = 'open'`, who.orgId, who.userId)).length > 0) return false
  const rows = await q<Asked & { label: number; sawOutsideText: boolean }>(`SELECT "id","goal","coworkerId","modelId","projectId","createdAt" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND ${ASKED} AND "status" <> 'failed' AND "createdAt" > $3::timestamptz ORDER BY "createdAt" DESC, "id" LIMIT 300`, who.orgId, who.userId, new Date(now.getTime() - (WEEKS * 7 - 1) * DAY).toISOString())
  const refused = await q<{ goal: string }>(`SELECT "body"->>'goal' AS "goal" FROM "CoworkerOffer" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = 'repeat' AND "status" IN ('no','yes') LIMIT 300`, who.orgId, who.userId)
  for (const j of rows.filter((r) => now.getTime() - r.createdAt.getTime() < DAY)) {
    if (onlyOnce(j.goal, j.createdAt) || refused.some((r) => sameKind(r.goal, j.goal)) || (await repeatsAlready(q, who, j.goal))) continue
    const h = habit(rows.filter((r) => r.id === j.id || sameKind(r.goal, j.goal)))
    if (!h) continue
    const day = DAYS[h.weekday - 1]!
    const r = await makeOffer(q, who, {
      kind: 'repeat', source: `job:${j.id}`, jobId: j.id, coworkerId: j.coworkerId, title: `Shall this be done every ${day} by itself?`, why: `You asked for it on three ${day}s: "${cutText(j.goal.replace(/\s+/g, ' '), 160)}". It would start at ${h.time} and ask before it sends or changes anything.`,
      body: { goal: j.goal, days: [h.weekday], time: h.time },
    }, now)
    if (r.ok) return true
  }
  return false
}

/** Yes: the same words, coworker, model and project, each week. */
export const takeRepeat: Taker = async (q, who, o, now) => {
  const [j] = o.jobId ? await q<Asked>(`SELECT * FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, who.orgId, who.userId, o.jobId) : []
  const days = Array.isArray(o.body.days) ? o.body.days.filter((d): d is number => typeof d === 'number') : []
  if (!j || days.length === 0 || typeof o.body.time !== 'string') return { ok: false, why: 'not-found' }
  return new Schedules({ db: { tx: (fn) => fn(q) }, now: () => now.getTime() }).create(who, { kind: 'job', goal: j.goal, coworkerId: j.coworkerId, modelId: j.modelId, projectId: j.projectId, rule: { every: 'week', days, time: o.body.time }, needsComputer: false })
}
