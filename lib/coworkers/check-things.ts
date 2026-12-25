/** Which finished work is a check of the firm for? One piece of SQL for the reader and for the job that waits for it. */
import type { Query } from './db'

/** A shorter answer is only a word in passing. */
export const LEAST_ANSWER = 200
/** A reader that does not come keeps nobody waiting longer than this. */
export const HELD_AT_MOST_MS = 15 * 60_000

/** The check `c` is for the project of the job `j`, or for all. */
export const FOR_JOB = `(c."projectId" IS NULL OR c."projectId" = j."projectId") AND (c."clientId" IS NULL OR c."clientId" = (SELECT p."clientId" FROM "Project" p WHERE p."organizationId" = j."organizationId" AND p."id" = j."projectId"))`

/** Files and answers of the jobs in `jobs` that a check is for and nobody has looked over. `must`: only checks that have to be right. */
export const unlooked = (jobs: string, must: boolean): string => `
  "rests" AS (SELECT j.* FROM "CoworkerJob" j WHERE j."parentJobId" IS NULL AND j."checkId" IS NULL AND ${jobs}),
  "on" AS (SELECT j."id" AS "jobId", k AS "kind", min(c."acceptedAt") AS "since" FROM "rests" j JOIN "CoworkerFirmCheck" c ON c."organizationId" = j."organizationId" AND c."status" = 'on' AND ${FOR_JOB}${must ? ` AND c."level" = 'critical'` : ''}, unnest(c."kinds") k GROUP BY 1, 2),
  "things" AS (SELECT t.* FROM (
    SELECT j."organizationId", j."userId", j."id" AS "jobId", o."kind", f."id" AS "target", f."name", f."createdAt" FROM "rests" j JOIN "CoworkerFile" f ON f."organizationId" = j."organizationId" AND f."jobId" = j."id" AND f."source" = 'coworker'
      JOIN "on" o ON o."jobId" = j."id" AND f."type" = CASE o."kind" WHEN 'word' THEN 'docx' WHEN 'pdf' THEN 'pdf' WHEN 'excel' THEN 'xlsx' WHEN 'slides' THEN 'pptx' END AND f."createdAt" >= o."since"
      WHERE NOT EXISTS (SELECT 1 FROM "CoworkerFile" n WHERE n."organizationId" = f."organizationId" AND n."jobId" = f."jobId" AND n."source" = 'coworker' AND n."name" = f."name" AND n."no" > f."no")
    UNION ALL
    SELECT j."organizationId", j."userId", j."id", 'answer', m."id", left(m."text", 80), m."createdAt" FROM "rests" j JOIN "on" o ON o."jobId" = j."id" AND o."kind" = 'answer'
      JOIN LATERAL (SELECT * FROM "CoworkerMessage" x WHERE x."organizationId" = j."organizationId" AND x."jobId" = j."id" AND x."role" = 'coworker' ORDER BY x."seq" DESC LIMIT 1) m ON length(m."text") >= ${LEAST_ANSWER} AND m."createdAt" >= o."since"
      WHERE j."status" <> 'waiting' OR j."statusReason" = 'being-checked') t
    WHERE NOT EXISTS (SELECT 1 FROM "CoworkerLookOver" l WHERE l."organizationId" = t."organizationId" AND l."target" = t."target"))`

/** Asked when a job is about to be done: is there work in it that must be right and that nobody has read? */
export async function mustBeRead(q: Query, orgId: string, jobId: string): Promise<boolean> {
  return (await q(`WITH ${unlooked(`j."organizationId" = $1 AND j."id" = $2`, true)} SELECT 1 AS x FROM "things" LIMIT 1`, orgId, jobId)).length > 0
}

/** The answer is written and stands in the talk. The job is not done before the reader had it, or had its time. */
export async function holdForReader(q: Query, orgId: string, jobId: string, now: Date): Promise<void> {
  await q(`UPDATE "CoworkerJob" SET "status" = 'waiting', "statusReason" = 'being-checked', "heldForCheck" = $3::timestamptz, "leaseBy" = NULL, "leaseUntil" = NULL, "updatedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, orgId, jobId, now.toISOString())
}
