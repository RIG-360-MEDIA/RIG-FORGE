/**
 * A watch over everything that should go on by itself: repeating jobs that did not start, jobs that wait for nothing,
 * work nobody took up, and no worker at all. Plain SQL, no model. Each thing is told once, all of one person's in one
 * note, and never again while it lasts. The worker looks at the first three; that no worker is there can only be seen
 * from outside, so the web app asks for that.
 */
import type { CoworkerDb, Query } from './db'
import { troubles } from './health'
import { tell } from './notify'
import { cutText } from './record'

export type FindingKind = 'repeat-is-late' | 'waits-for-nothing' | 'not-taken-up' | 'no-worker' | 'fails-often'
interface Found { organizationId: string; userId: string; kind: FindingKind; about: string; goal: string }

const MINUTE = 60_000
const DAY = 86_400_000
/** How often it looks. */
export const WATCH_EVERY_MS = 5 * MINUTE
const LATE_MS = 30 * MINUTE
const NOTHING_MS = 15 * MINUTE
/** With one model machine a job may wait in line for a good while; only a very long wait is a fault. */
const LINE_MS = 2 * 60 * MINUTE
const ALIVE_MS = 3 * MINUTE
const MOST = 500
const LINK = '/dashboard/coworkers?watch=1'

const SAY: Readonly<Record<FindingKind, string>> = {
  'repeat-is-late': 'should have started and did not', 'waits-for-nothing': 'has stopped without a reason', 'not-taken-up': 'has been in line for more than two hours', 'no-worker': 'Coworkers are not at work now. What you asked for is kept and starts when they are back', 'fails-often': '',
}

export async function stillAlive(db: CoworkerDb, worker: string, now: Date): Promise<void> {
  await db.tx(async (q) => {
    await q(`INSERT INTO "CoworkerAlive" ("worker","at") VALUES ($1,$2::timestamptz) ON CONFLICT ("worker") DO UPDATE SET "at" = $2::timestamptz`, worker, now.toISOString())
    await q(`DELETE FROM "CoworkerAlive" WHERE "at" < $1::timestamptz`, new Date(now.getTime() - DAY).toISOString())
  })
}
export async function anyWorker(q: Query, now: Date): Promise<boolean> {
  return (await q(`SELECT 1 AS x FROM "CoworkerAlive" WHERE "at" > $1::timestamptz LIMIT 1`, new Date(now.getTime() - ALIVE_MS).toISOString())).length > 0
}

const INSIDE = `
  SELECT "organizationId", "userId", 'repeat-is-late' AS "kind", "id" AS "about", "goal" FROM "CoworkerSchedule" WHERE "status" = 'on' AND "nextAt" < $1::timestamptz
  UNION ALL SELECT j."organizationId", j."userId", 'waits-for-nothing', j."id", j."goal" FROM "CoworkerJob" j WHERE j."parentJobId" IS NULL AND j."status" = 'waiting' AND j."updatedAt" < $2::timestamptz AND (j."notBefore" IS NULL OR j."notBefore" < $2::timestamptz)
    AND NOT EXISTS (WITH RECURSIVE family AS (SELECT j."id" UNION SELECT c."id" FROM "CoworkerJob" c JOIN family f ON c."parentJobId" = f."id" WHERE c."organizationId" = j."organizationId")
      SELECT 1 FROM family f WHERE EXISTS (SELECT 1 FROM "CoworkerAction" a WHERE a."organizationId" = j."organizationId" AND a."jobId" = f."id" AND a."status" IN ('waiting','approved','running'))
        OR EXISTS (SELECT 1 FROM "CoworkerJob" c WHERE c."organizationId" = j."organizationId" AND c."id" = f."id" AND c."id" <> j."id" AND (c."status" = 'queued' OR (c."status" = 'working' AND c."leaseUntil" > $2::timestamptz))))
  UNION ALL SELECT "organizationId", "userId", 'not-taken-up', "id", "goal" FROM "CoworkerJob" WHERE "parentJobId" IS NULL AND (("status" = 'queued' AND "updatedAt" < $3::timestamptz AND ("notBefore" IS NULL OR "notBefore" < $3::timestamptz)) OR ("status" = 'working' AND "leaseUntil" < $2::timestamptz))
  LIMIT ${MOST}`
/** Those whose jobs are held up by it; and once for each admin, who can do something. */
const OUTSIDE = `
  SELECT DISTINCT j."organizationId", j."userId", 'no-worker' AS "kind", '' AS "about", '' AS "goal" FROM "CoworkerJob" j WHERE j."status" IN ('queued','working')
  UNION SELECT DISTINCT u."organizationId", u."id", 'no-worker', '', '' FROM "User" u WHERE u."isActive" AND u."role"::text IN ('ADMIN','SUPER_ADMIN') AND EXISTS (SELECT 1 FROM "CoworkerJob" j WHERE j."organizationId" = u."organizationId")
  LIMIT ${MOST}`

/** What is new is told, what lasts is not told again, what is over is closed. */
async function report(q: Query, kinds: readonly FindingKind[], found: readonly Found[], now: Date): Promise<number> {
  const news: Found[] = []
  for (const f of found) {
    const fresh = await q(
      `INSERT INTO "CoworkerFinding" ("organizationId","userId","kind","about","foundAt","toldAt") VALUES ($1,$2,$3,$4,$5::timestamptz,$5::timestamptz)
       ON CONFLICT ("organizationId","userId","kind","about") DO UPDATE SET "overAt" = NULL, "foundAt" = $5::timestamptz, "toldAt" = $5::timestamptz WHERE "CoworkerFinding"."overAt" IS NOT NULL AND "CoworkerFinding"."toldAt" < $6::timestamptz RETURNING "kind"`,
      f.organizationId, f.userId, f.kind, f.about, now.toISOString(), new Date(now.getTime() - DAY).toISOString())
    if (fresh.length > 0) news.push(f)
    // It came back within a day: open again, but not told again.
    else await q(`UPDATE "CoworkerFinding" SET "overAt" = NULL WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = $3 AND "about" = $4 AND "overAt" IS NOT NULL`, f.organizationId, f.userId, f.kind, f.about)
  }
  const key = (f: Pick<Found, 'organizationId' | 'userId' | 'kind' | 'about'>): string => [f.organizationId, f.userId, f.kind, f.about].join('\n')
  if (found.length < MOST) await q(`UPDATE "CoworkerFinding" SET "overAt" = $1::timestamptz WHERE "overAt" IS NULL AND "kind" = ANY($2::text[]) AND NOT ("organizationId" || E'\\n' || "userId" || E'\\n' || "kind" || E'\\n' || "about") = ANY($3::text[])`, now.toISOString(), [...kinds], found.map(key))
  const people = new Map<string, Found[]>()
  for (const f of news) people.set(`${f.organizationId}\n${f.userId}`, [...(people.get(`${f.organizationId}\n${f.userId}`) ?? []), f])
  for (const its of people.values()) {
    const lines = its.slice(0, 3).map((f) => (f.kind === 'fails-often' ? f.goal : f.goal ? `"${cutText(f.goal.replace(/\s+/g, ' '), 90)}" ${SAY[f.kind]}` : SAY[f.kind]))
    await tell(q, { orgId: its[0]!.organizationId, userId: its[0]!.userId }, { title: its[0]!.kind === 'no-worker' ? 'Coworkers are away' : its.every((f) => f.kind === 'fails-often') ? 'Something fails again and again' : its.length === 1 ? 'A job needs a look' : `${its.length} jobs need a look`, body: [...lines, ...(its.length > 3 ? [`and ${its.length - 3} more`] : [])].join('. ') + '.', link: LINK, bad: true }, now)
  }
  return news.length
}

const alone = async (q: Query): Promise<boolean> => (await q<{ got: boolean }>(`SELECT pg_try_advisory_xact_lock(7244, 0) AS "got"`))[0]!.got

/** Inside the worker, every five minutes. How many new things were told. */
export async function watchOver(db: CoworkerDb, now: Date): Promise<number> {
  return db.tx(async (q) => {
    if (!(await alone(q))) return 0
    const found = await q<Found>(INSIDE, new Date(now.getTime() - LATE_MS).toISOString(), new Date(now.getTime() - NOTHING_MS).toISOString(), new Date(now.getTime() - LINE_MS).toISOString())
    const failing = (await troubles(q, now)).slice(0, MOST).map((f): Found => ({ ...f, kind: 'fails-often' }))
    return (await report(q, ['repeat-is-late', 'waits-for-nothing', 'not-taken-up'], found, now)) + (await report(q, ['fails-often'], failing, now))
  })
}

/** From the web app: when a person opens the page, and by Forge's own timer. Cheap when a worker is there. */
export async function watchWorker(db: CoworkerDb, now: Date): Promise<'at-work' | 'away'> {
  return db.tx(async (q) => {
    const there = await anyWorker(q, now)
    if (await alone(q)) await report(q, ['no-worker'], there ? [] : await q<Found>(OUTSIDE), now)
    return there ? 'at-work' as const : 'away' as const
  })
}
