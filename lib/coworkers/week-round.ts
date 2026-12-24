/**
 * Once a week Forge looks round for each person: questions nobody answered, things that waited for a yes, jobs that stand
 * still, repeating jobs that stopped or broke, answers that did not come. Counted by code, no model is asked. With nothing
 * new there is no bell, no line is told twice, and who was away for 30 days hears nothing. One press switches it off.
 */
import type { CoworkerDb, Query } from './db'
import { tell } from './notify'
import { isOff } from './off'
import type { Person } from './passkeys'
import { cutText } from './record'
import { STOPPED_BY_PERSON } from './stop'
import { INDIA, inZone, plusDays } from './zones'

export type WeekKind = 'question' | 'yes' | 'still' | 'repeat' | 'answer' | 'tip'
/** `key`: what it is about. The same key is never told again. */
export interface WeekLine { key: string; kind: WeekKind; text: string; link: string }
export interface WeekView { on: boolean; /** The Monday of the week these lines are from. */ week: string | null; lines: WeekLine[] }

const DAY = 86_400_000
const PLACE = '/dashboard/coworkers'
export const WEEK_LINK = `${PLACE}?week=1`
/** What is younger has had its own bell a moment ago. */
const OPEN_DAYS = 2
/** What is older is nobody's business any more. */
const OLD_DAYS = 30
const AWAY_DAYS = 30
const [FROM, TO] = ['09:00', '18:00']
const MOST_LINES = 12
const IN_BELL = 3
const KEPT_KEYS = 1000

const short = (s: string): string => cutText(s.replace(/\s+/g, ' ').trim(), 100)
const daysAgo = (at: Date, now: Date): string => { const n = Math.max(1, Math.floor((now.getTime() - at.getTime()) / DAY)); return n === 1 ? 'a day' : `${n} days` }
const job = (id: string): string => `${PLACE}?job=${encodeURIComponent(id)}`
export const mondayOf = (now: Date): string => { const l = inZone(now.getTime(), INDIA); return plusDays(l.date, 1 - l.weekday) }

/** Cards that ran out, or still wait, and that nobody took up in another way since. */
async function cards(q: Query, who: Person, now: Date): Promise<WeekLine[]> {
  const rows = await q<{ id: string; tool: string; summary: string; jobId: string; goal: string; createdAt: Date }>(
    `SELECT a."id", a."tool", a."summary", j."id" AS "jobId", j."goal", a."createdAt" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
     WHERE a."organizationId" = $1 AND j."userId" = $2 AND a."seniorUserId" IS NULL AND a."tool" NOT IN ('team','review') AND a."undoes" IS NULL AND a."createdAt" BETWEEN $3::timestamptz AND $4::timestamptz
       AND (a."status" = 'waiting' OR (a."status" = 'expired' AND j."statusReason" IS DISTINCT FROM $5
         AND NOT EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" = j."id" AND m."role" = 'person' AND m."createdAt" > a."createdAt")
         AND NOT EXISTS (SELECT 1 FROM "CoworkerAction" b WHERE b."organizationId" = $1 AND b."jobId" = a."jobId" AND b."tool" = a."tool" AND b."action" = a."action" AND b."createdAt" > a."createdAt" AND b."status" IN ('done','approved','running','unsure','rejected','waiting'))))
     ORDER BY a."createdAt", a."id" LIMIT 100`, who.orgId, who.userId, new Date(now.getTime() - OLD_DAYS * DAY).toISOString(), new Date(now.getTime() - OPEN_DAYS * DAY).toISOString(), STOPPED_BY_PERSON)
  return rows.map((a) => a.tool === 'person'
    ? { key: `card:${a.id}`, kind: 'question' as const, text: `A question has been open for ${daysAgo(a.createdAt, now)}: "${short(a.goal)}"`, link: job(a.jobId) }
    : { key: `card:${a.id}`, kind: 'yes' as const, text: `This asked for your yes ${daysAgo(a.createdAt, now)} ago and got no answer: ${short(a.summary)}`, link: job(a.jobId) })
}

async function standingStill(q: Query, who: Person, now: Date): Promise<WeekLine[]> {
  const rows = await q<{ id: string; goal: string; title: string | null; updatedAt: Date }>(
    `SELECT "id","goal","title","updatedAt" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND "scheduleId" IS NULL AND "status" = 'paused' AND "updatedAt" BETWEEN $3::timestamptz AND $4::timestamptz ORDER BY "updatedAt","id" LIMIT 50`,
    who.orgId, who.userId, new Date(now.getTime() - OLD_DAYS * DAY).toISOString(), new Date(now.getTime() - OPEN_DAYS * DAY).toISOString())
  return rows.map((j) => ({ key: `job:${j.id}`, kind: 'still', text: `A job has stood still for ${daysAgo(j.updatedAt, now)}: "${short(j.title || j.goal)}"`, link: job(j.id) }))
}

/** Paused by the program, not by the person; or on, and it broke in the last week. */
async function repeating(q: Query, who: Person, now: Date): Promise<WeekLine[]> {
  const rows = await q<{ id: string; goal: string; status: string; statusReason: string | null; broke: number; last: string | null; good: boolean }>(
    `SELECT s."id", s."goal", s."status", s."statusReason", COALESCE(r."broke", 0) AS "broke", r."last", COALESCE(r."good", false) AS "good" FROM "CoworkerSchedule" s
     LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE j."status" = 'failed')::int AS "broke", (array_agg(j."id" ORDER BY j."createdAt" DESC) FILTER (WHERE j."status" = 'failed'))[1] AS "last",
         (array_agg(j."status" ORDER BY j."createdAt" DESC))[1] = 'done' AS "good" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."scheduleId" = s."id" AND j."parentJobId" IS NULL AND j."status" IN ('failed','done') AND j."createdAt" > $3::timestamptz) r ON true
     WHERE s."organizationId" = $1 AND s."userId" = $2 AND ((s."status" = 'paused' AND s."statusReason" IS NOT NULL) OR (s."status" = 'on' AND r."broke" > 0)) ORDER BY s."createdAt", s."id" LIMIT 50`,
    who.orgId, who.userId, new Date(now.getTime() - 7 * DAY).toISOString())
  return rows.flatMap((s): WeekLine[] => {
    const link = `${PLACE}?repeat=${encodeURIComponent(s.id)}`
    if (s.status === 'paused') return [{ key: `paused:${s.id}:${s.statusReason}`, kind: 'repeat', text: `A repeating job stopped by itself: "${short(s.goal)}"`, link }]
    // The last run went well: it has put itself right.
    return s.good ? [] : [{ key: `broke:${s.id}:${s.last}`, kind: 'repeat', text: `A repeating job broke ${s.broke === 1 ? 'once' : `${s.broke} times`} in the last week: "${short(s.goal)}"`, link }]
  })
}

async function late(q: Query, who: Person, now: Date): Promise<WeekLine[]> {
  const rows = await q<{ id: string; name: string; about: string; lateAt: Date }>(
    `SELECT "id","name","about","lateAt" FROM "CoworkerReplyWait" WHERE "organizationId" = $1 AND "userId" = $2 AND "state" = 'waiting' AND "nudgeJobId" IS NULL AND "lateAt" BETWEEN $3::timestamptz AND $4::timestamptz ORDER BY "lateAt","id" LIMIT 40`,
    who.orgId, who.userId, new Date(now.getTime() - OLD_DAYS * DAY).toISOString(), new Date(now.getTime() - OPEN_DAYS * DAY).toISOString())
  return rows.map((w) => ({ key: `late:${w.id}`, kind: 'answer', text: `${short(w.name)} has still not answered about ${short(w.about)}. Forge can write a reminder.`, link: `${PLACE}?awaited=1&id=${encodeURIComponent(w.id)}` }))
}

/** Parts of Forge this person has never used. Only said next to something else, one each week: it alone rings no bell. */
const TIPS: ReadonlyArray<{ key: string; table: string; text: string; link: string }> = [
  { key: 'tip:repeat', table: 'CoworkerSchedule', text: 'You have no repeating job yet. A coworker can do something every week by itself.', link: `${PLACE}?watch=1` },
  { key: 'tip:remind', table: 'CoworkerReminder', text: 'You have not used reminders yet. Say "remind me on Friday" to a coworker.', link: `${PLACE}?reminders=1` },
  { key: 'tip:await', table: 'CoworkerReplyWait', text: 'Forge can tell you when somebody answers an email. Say "tell me when Ravi answers".', link: `${PLACE}?awaited=1` },
  { key: 'tip:book', table: 'CoworkerBook', text: 'Coworkers can learn a document and use its rules in every job: your CAD standard, or a contract.', link: `${PLACE}?document=1` },
]
async function tip(q: Query, who: Person, said: readonly string[]): Promise<WeekLine[]> {
  for (const t of TIPS) {
    if (said.includes(t.key)) continue
    if ((await q(`SELECT 1 AS x FROM "${t.table}" WHERE "organizationId" = $1 AND "userId" = $2 LIMIT 1`, who.orgId, who.userId)).length === 0) return [{ key: t.key, kind: 'tip', text: t.text, link: t.link }]
  }
  return []
}

/** What is open for this person and was not told before. */
export async function openThings(q: Query, who: Person, said: readonly string[], now: Date): Promise<WeekLine[]> {
  const found = [...(await cards(q, who, now)), ...(await standingStill(q, who, now)), ...(await repeating(q, who, now)), ...(await late(q, who, now))].filter((l) => !said.includes(l.key))
  // A job that stands still because of its question is told once.
  const asked = new Set(found.filter((l) => l.key.startsWith('card:')).map((l) => l.link))
  const once = found.filter((l) => l.kind !== 'still' || !asked.has(l.link)).slice(0, MOST_LINES)
  return once.length === 0 ? [] : [...once, ...(await tip(q, who, said))]
}

interface Row { off: boolean; week: string | null; lines: WeekLine[]; said: string[] }
const rowOf = async (q: Query, who: Person, lock = false): Promise<Row | null> => (await q<Row>(`SELECT "off","week","lines","said" FROM "CoworkerWeekRound" WHERE "organizationId" = $1 AND "userId" = $2${lock ? ' FOR UPDATE SKIP LOCKED' : ''}`, who.orgId, who.userId))[0] ?? null

/** One person, once. True when a bell rang. */
async function lookRound(q: Query, who: Person, week: string, now: Date, stillHere: StillHere): Promise<boolean> {
  await q(`INSERT INTO "CoworkerWeekRound" ("organizationId","userId") VALUES ($1,$2) ON CONFLICT DO NOTHING`, who.orgId, who.userId)
  // Another worker has it, or had it a moment ago.
  const row = await rowOf(q, who, true)
  if (!row || row.off || row.week === week) return false
  const may = (await stillHere(q, who.orgId, who.userId)) && !(await isOff(q, who.orgId, '', who.userId))
  const lines = may ? await openThings(q, who, row.said, now) : []
  await q(
    `UPDATE "CoworkerWeekRound" SET "week" = $3, "at" = $4::timestamptz, "lines" = $5::jsonb, "said" = $6::text[] WHERE "organizationId" = $1 AND "userId" = $2`,
    who.orgId, who.userId, week, now.toISOString(), JSON.stringify(lines), [...row.said, ...lines.map((l) => l.key)].slice(-KEPT_KEYS))
  const open = lines.filter((l) => l.kind !== 'tip')
  if (open.length === 0) return false
  const more = open.length - IN_BELL
  await tell(q, who, { title: open.length === 1 ? 'One thing is still open' : `${open.length} things are still open`, body: cutText(`${open.slice(0, IN_BELL).map((l) => l.text).join(' ')}${more > 0 ? ` And ${more} more.` : ''}`, 500), link: WEEK_LINK }, now)
  return true
}

type StillHere = (q: Query, orgId: string, userId: string) => Promise<boolean>
/** Safe to call often: from Monday morning on, once for each person who used coworkers in the last 30 days. */
export async function weekRound(db: CoworkerDb, now: Date, stillHere: StillHere): Promise<number> {
  const { time } = inZone(now.getTime(), INDIA)
  if (time < FROM || time >= TO) return 0
  const week = mondayOf(now)
  const people = await db.tx((q) => q<{ o: string; u: string }>(
    `SELECT DISTINCT j."organizationId" AS "o", j."userId" AS "u" FROM "CoworkerJob" j
     WHERE j."parentJobId" IS NULL AND (
         (j."createdAt" > $1::timestamptz AND j."scheduleId" IS NULL AND j."mailStartId" IS NULL AND j."standing" IS NULL)
         OR EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = j."organizationId" AND m."jobId" = j."id" AND m."role" = 'person' AND m."createdAt" > $1::timestamptz))
       AND NOT EXISTS (SELECT 1 FROM "CoworkerWeekRound" w WHERE w."organizationId" = j."organizationId" AND w."userId" = j."userId" AND (w."off" OR w."week" = $2)) ORDER BY 1, 2 LIMIT 500`,
    new Date(now.getTime() - AWAY_DAYS * DAY).toISOString(), week))
  let rang = 0
  for (const p of people) if (await db.tx((q) => lookRound(q, { orgId: p.o, userId: p.u }, week, now, stillHere))) rang += 1
  return rang
}

/** What was told in the last round. Things that are settled since then may still stand here: each line leads to its place. */
export async function weekView(q: Query, who: Person): Promise<WeekView> {
  const row = await rowOf(q, who)
  return { on: !row?.off, week: row?.week ?? null, lines: row?.lines ?? [] }
}
/** Off: no more bells. The person can switch it on again at the same place. */
export async function turnWeek(q: Query, who: Person, on: boolean): Promise<void> {
  await q(`INSERT INTO "CoworkerWeekRound" ("organizationId","userId","off") VALUES ($1,$2,$3) ON CONFLICT ("organizationId","userId") DO UPDATE SET "off" = $3`, who.orgId, who.userId, !on)
}
