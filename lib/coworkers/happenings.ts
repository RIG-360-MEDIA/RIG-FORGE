/**
 * Things that happen inside Forge and can start a standing job: a file put into a project's talk, an answer to a
 * proposal, a question from a site; and what google-look.ts saw in the person's calendar and Drive. Found with plain SQL, no model; only what this person may see in Forge anyway; each
 * thing is given to a job once, and again only when that run broke.
 */
import type { Query } from './db'
import type { Person } from './passkeys'
import { GOOGLE_KINDS } from './google-look'
import { cutText } from './record'

export type Happening = 'new-file' | 'proposal-reply' | 'question' | 'event' | 'drive-file'
export interface Thing { key: string; line: string; /** It came from the person's own Google: private, and written by others. */ outside?: true }

/** For one run. The rest comes with the next. */
const MOST = 20
const TRIES = 3
export const RUNS_A_DAY = 10

const ADMIN = `u."role"::text IN ('ADMIN','SUPER_ADMIN')`
/** `$1` firm, `$2` person, `$3` since, `$4` one project or empty, `$5` the job it is for. Times in Forge's own tables are UTC without a zone. */
const SINCE = `> ($3::timestamptz AT TIME ZONE 'UTC')`
const MEMBER = `p."organizationId" = $1 AND p."isActive" AND ($4::text IS NULL OR p."id" = $4) AND (${ADMIN} OR p."leadId" = $2 OR EXISTS (SELECT 1 FROM "ProjectMember" m WHERE m."projectId" = p."id" AND m."userId" = $2))`
const ME = `JOIN "User" u ON u."id" = $2 AND u."organizationId" = $1 AND u."isActive"`

/** Written down by google-look.ts, for this person alone. What a coworker did itself in the last moments is no news to it. */
const fromGoogle = (kind: 'event' | 'drive-file', tool: string): string => `SELECT n."key", n."line", n."at" FROM "CoworkerGoogleNews" n
    WHERE n."organizationId" = $1 AND n."userId" = $2 AND ($4::text IS NULL OR true) AND n."kind" = '${kind}' AND n."at" > $3::timestamptz AND NOT EXISTS (
      SELECT 1 FROM "CoworkerAction" x JOIN "CoworkerJob" xj ON xj."organizationId" = x."organizationId" AND xj."id" = x."jobId" WHERE x."organizationId" = $1 AND xj."userId" = $2 AND x."tool" = '${tool}' AND x."risk" <> 'R' AND x."status" IN ('done','running','unsure')
        AND (x."status" <> 'done' OR n."ref" IN (x."result"->>'id', x."args"->'event'->>'id')) AND n."at" BETWEEN x."startedAt" - interval '1 minute' AND COALESCE(x."finishedAt", now()) + interval '2 minutes')`

const FOUND: Readonly<Record<Happening, string>> = {
  // Anybody can invite the person or share a file with them. That starts nothing, unless the person said that it counts.
  event: `${fromGoogle('event', 'calendar')} AND (NOT n."outside" OR EXISTS (SELECT 1 FROM "CoworkerSchedule" s WHERE s."organizationId" = $1 AND s."id" = $5 AND s."outsideToo") OR EXISTS (SELECT 1 FROM "CoworkerAgain" g WHERE g."organizationId" = $1 AND g."id" = $5 AND g."outsideToo"))`,
  'drive-file': `${fromGoogle('drive-file', 'drive')} AND CASE WHEN EXISTS (SELECT 1 FROM "CoworkerSchedule" s WHERE s."organizationId" = $1 AND s."id" = $5 AND s."driveFolder" IS NOT NULL)
    THEN n."placeId" = (SELECT s."driveFolderId" FROM "CoworkerSchedule" s WHERE s."organizationId" = $1 AND s."id" = $5) ELSE NOT n."outside" END`,
  'new-file': `SELECT 'file:' || m."id" AS "key", 'New file "' || m."fileName" || '" in the project ' || p."name" || COALESCE(', task "' || k."title" || '"', '') || ', from ' || w."name" AS "line", m."createdAt" AS "at"
    FROM "ThreadMessage" m ${ME} JOIN "User" w ON w."id" = m."authorId" LEFT JOIN "ProjectThread" pt ON pt."id" = m."projectThreadId" LEFT JOIN "TaskThread" tt ON tt."id" = m."taskThreadId" LEFT JOIN "Task" k ON k."id" = tt."taskId"
      JOIN "Project" p ON p."id" = COALESCE(pt."projectId", k."projectId") AND ${MEMBER}
    WHERE m."organizationId" = $1 AND m."fileName" IS NOT NULL AND m."fileType" IS DISTINCT FROM 'link' AND m."createdAt" ${SINCE} AND (m."visibility"::text = 'TEAM' OR ${ADMIN} OR p."leadId" = $2)`,
  // On Forge's own page only admins see proposals.
  'proposal-reply': `SELECT 'proposal:' || r."id" || ':' || r."status" AS "key", 'Proposal ' || r."refNo" || CASE WHEN r."status" = 'ACCEPTED' THEN ' was accepted' ELSE ' was declined' END AS "line", COALESCE(r."acceptedAt", r."updatedAt") AS "at"
    FROM "Proposal" r ${ME} AND ${ADMIN} WHERE r."organizationId" = $1 AND r."status" IN ('ACCEPTED','DECLINED') AND ($4::text IS NULL OR r."projectId" = $4) AND COALESCE(r."acceptedAt", r."updatedAt") ${SINCE}`,
  // A question nobody took yet, or a new word in one that is this person's.
  question: `SELECT 'ticket:' || t."id" AS "key", 'Question "' || t."title" || '" (ticket ' || t."id" || ') in the project ' || p."name" || ', from ' || w."name" || ': ' || left(t."description", 300) AS "line", t."createdAt" AS "at"
    FROM "Ticket" t ${ME} JOIN "User" w ON w."id" = t."raisedById" JOIN "Project" p ON p."id" = t."projectId" AND ${MEMBER}
    WHERE t."organizationId" = $1 AND t."status"::text = 'OPEN' AND t."raisedById" <> $2 AND (t."helperId" IS NULL OR t."helperId" = $2) AND t."createdAt" ${SINCE}
    UNION ALL SELECT 'comment:' || c."id", 'New answer in "' || t."title" || '" (ticket ' || t."id" || ') in the project ' || p."name" || ', from ' || w."name" || ': ' || left(c."body", 300), c."createdAt"
    FROM "TicketComment" c ${ME} JOIN "Ticket" t ON t."id" = c."ticketId" AND t."organizationId" = $1 JOIN "User" w ON w."id" = c."authorId" JOIN "Project" p ON p."id" = t."projectId" AND ${MEMBER}
    WHERE c."organizationId" = $1 AND c."authorId" <> $2 AND $2 IN (t."raisedById", t."helperId") AND c."createdAt" ${SINCE}`,
}

/** What is new for this job, oldest first. */
export async function newThings(q: Query, who: Person, s: { id: string; projectId: string | null; createdAt: Date; freshFrom: Date | null }, what: Happening): Promise<Thing[]> {
  const since = new Date(Math.max(s.createdAt.getTime(), s.freshFrom?.getTime() ?? 0))
  const rows = await q<Thing>(
    `SELECT f."key", f."line" FROM (${FOUND[what]}) f WHERE NOT EXISTS (
       SELECT 1 FROM "CoworkerHappened" h LEFT JOIN "CoworkerJob" j ON j."organizationId" = h."organizationId" AND j."id" = h."jobId"
       WHERE h."organizationId" = $1 AND h."scheduleId" = $5 AND h."key" = f."key" AND (j."status" IS DISTINCT FROM 'failed' OR h."tries" >= ${TRIES}))
     ORDER BY f."at", f."key" LIMIT ${MOST}`, who.orgId, who.userId, since.toISOString(), s.projectId, s.id)
  const outside = GOOGLE_KINDS.some((k) => k === what)
  return rows.map((r) => ({ key: r.key, line: cutText(r.line.replace(/\s+/g, ' ').trim(), 400), ...(outside ? { outside: true as const } : {}) }))
}

/** In the same step that starts the job, so a thing is never given twice and never lost. */
export async function giveTo(q: Query, orgId: string, scheduleId: string, jobId: string, things: readonly Thing[], now: Date): Promise<void> {
  if (things.length === 0) return
  await q(
    `INSERT INTO "CoworkerHappened" ("organizationId","scheduleId","key","jobId","at") SELECT $1, $2, k, $3, $5::timestamptz FROM unnest($4::text[]) k
     ON CONFLICT ("organizationId","scheduleId","key") DO UPDATE SET "jobId" = $3, "tries" = "CoworkerHappened"."tries" + 1, "at" = $5::timestamptz`, orgId, scheduleId, jobId, things.map((t) => t.key), now.toISOString())
}

/** A flood of new things must not become a flood of jobs. */
export async function enoughToday(q: Query, orgId: string, scheduleId: string, now: Date): Promise<boolean> {
  return (await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "scheduleId" = $2 AND "parentJobId" IS NULL AND "createdAt" > $3::timestamptz LIMIT ${RUNS_A_DAY}`, orgId, scheduleId, new Date(now.getTime() - 86_400_000).toISOString())).length >= RUNS_A_DAY
}
