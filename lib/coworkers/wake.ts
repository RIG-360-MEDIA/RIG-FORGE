/** Putting a waiting job back in the line. A job waits for one reason at a time, and is only woken for that one. */
import { ASIDE_NEWS } from './card-aside'
import type { Query } from './db'

export const FINISHED: readonly string[] = ['done', 'stopped', 'failed']

/** Something it was not told yet. `org` and `job` as SQL. */
export const UNREAD = (org: string, job: string): string => `(EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = ${org} AND m."jobId" = ${job} AND m."role" IN ('person','asks','news') AND m."turn" IS NULL) OR ${ASIDE_NEWS(org, job)})`

/**
 * Nothing the coworker asked for holds it up. An "Undo" is between the person and the change. Cards that were set aside
 * hold up only its end: then it goes on when there is something new to read.
 */
export const CAN_GO_ON = (org: string, job: string): string => `(NOT EXISTS (SELECT 1 FROM "CoworkerAction" h WHERE h."organizationId" = ${org} AND h."jobId" = ${job} AND h."undoes" IS NULL AND h."asideAt" IS NULL AND h."status" IN ('waiting','approved','running'))
  AND (NOT EXISTS (SELECT 1 FROM "CoworkerAction" h WHERE h."organizationId" = ${org} AND h."jobId" = ${job} AND h."undoes" IS NULL AND h."status" IN ('waiting','approved','running')) OR ${UNREAD(org, job)}))`
export async function nothingWaits(q: Query, orgId: string, jobId: string): Promise<boolean> {
  return (await q<{ go: boolean }>(`SELECT ${CAN_GO_ON('$1', '$2')} AS "go"`, orgId, jobId))[0]?.go ?? false
}

const OPEN_QUESTION = `EXISTS (SELECT 1 FROM "CoworkerAction" x WHERE x."organizationId" = c."organizationId" AND x."jobId" = c."id" AND x."tool" = 'team' AND x."action" = 'question' AND x."status" = 'waiting')`

/** The coworker that leads has something to do: its helpers are done, one of them asks something, or the person wrote. */
export async function leadCanGoOn(q: Query, orgId: string, jobId: string, helpers: readonly string[]): Promise<boolean> {
  const [r] = await q<{ go: boolean }>(
    `SELECT (NOT EXISTS (SELECT 1 FROM "CoworkerJob" c WHERE c."organizationId" = $1 AND c."id" = ANY($3::text[]) AND NOT c."status" = ANY($4::text[]))
       OR EXISTS (SELECT 1 FROM "CoworkerJob" c WHERE c."organizationId" = $1 AND c."id" = ANY($3::text[]) AND ${OPEN_QUESTION})
       OR EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" = $2 AND m."role" = 'person' AND m."turn" IS NULL)) AS go`,
    orgId, jobId, helpers, FINISHED)
  return r?.go ?? false
}

/** Called when a helper stops to ask, and when the person writes: the one that leads need not wait for the last helper. */
export async function wakeLead(q: Query, orgId: string, jobId: string, now: Date): Promise<void> {
  await q(`UPDATE "CoworkerJob" SET "status" = 'queued', "updatedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'waiting' AND "statusReason" = 'waiting-for-helper'`, orgId, jobId, now.toISOString())
}

/**
 * Which helpers' results are read at this place of the talk, and which are still at work. What was read at a step stays
 * read there. Once the talk has gone past this place, nothing is added to it: a helper that finished since is read later.
 */
export async function helperState(q: Query, orgId: string, jobId: string, place: number, asked: ReadonlyArray<{ step: string; jobId: string }>): Promise<{ ready: string[]; open: string[]; goOn: boolean }> {
  const [j] = await q<{ heard: number; wrote: boolean }>(
    `SELECT j."heard", EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" = $2 AND m."role" = 'person' AND m."turn" IS NULL) AS "wrote" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" = $2`, orgId, jobId)
  const rows = await q<{ step: string; id: string; read: boolean; open: boolean }>(
    `SELECT a."step", a."id", EXISTS (SELECT 1 FROM "CoworkerAction" r WHERE r."organizationId" = $1 AND r."jobId" = $2 AND r."requestKey" = a."step") AS "read",
       EXISTS (SELECT 1 FROM "CoworkerJob" c WHERE c."organizationId" = $1 AND c."id" = a."id" AND c."parentJobId" = $2 AND NOT c."status" = ANY($5::text[])) AS "open"
     FROM unnest($3::text[], $4::text[]) AS a("step", "id")`, orgId, jobId, asked.map((x) => x.step), asked.map((x) => x.jobId), FINISHED)
  const past = (j?.heard ?? 0) >= place
  const ready = rows.filter((r) => r.read || (!past && !r.open)).map((r) => r.step)
  const open = rows.filter((r) => !ready.includes(r.step)).map((r) => r.id)
  return { ready, open, goOn: open.length > 0 && (past || (j?.wrote ?? false)) }
}

export interface HelperQuestion { id: string; coworker: string; question: string; guess: string }
/**
 * What helpers asked in this turn: first what was answered, in that order, then what is still open. Once the talk has
 * gone past this place nothing is added to it. Reading a question makes the job as strict as the helper's, before any
 * model sees it.
 */
export async function helperQuestions(q: Query, orgId: string, jobId: string, turn: number, place: number, asked: ReadonlyArray<{ step: string; jobId: string }>): Promise<HelperQuestion[]> {
  const rows = await q<{ id: string; coworkerId: string; args: { question: string; myGuess: string }; label: number; outside: boolean }>(
    `SELECT x."id", c."coworkerId", x."args", c."label", c."sawOutsideText" AS "outside" FROM unnest($4::text[], $5::text[]) AS a("step", "id")
       JOIN "CoworkerJob" c ON c."organizationId" = $1 AND c."id" = a."id" AND c."parentJobId" = $2
       JOIN "CoworkerAction" x ON x."organizationId" = $1 AND x."jobId" = c."id" AND x."tool" = 'team' AND x."action" = 'question'
       LEFT JOIN "CoworkerAction" r ON r."organizationId" = $1 AND r."jobId" = $2 AND r."tool" = 'team' AND r."action" = 'answer' AND r."args"->>'question' = x."id"
     WHERE r."requestKey" LIKE $3 OR (r."id" IS NULL AND x."status" = 'waiting' AND (SELECT "heard" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2) < $6::int AND NOT EXISTS (SELECT 1 FROM "CoworkerAction" d WHERE d."organizationId" = $1 AND d."jobId" = $2 AND d."requestKey" = a."step"))
     ORDER BY r."id" IS NULL, length(r."requestKey"), r."requestKey", x."createdAt", x."id"`, orgId, jobId, `t${turn}q%`, asked.map((x) => x.step), asked.map((x) => x.jobId), place)
  if (rows.length > 0) await q(`UPDATE "CoworkerJob" SET "label" = GREATEST("label", $3::smallint), "sawOutsideText" = "sawOutsideText" OR $4::boolean WHERE "organizationId" = $1 AND "id" = $2`, orgId, jobId, Math.max(...rows.map((r) => r.label)), rows.some((r) => r.outside))
  return rows.map((r) => ({ id: r.id, coworker: r.coworkerId, question: r.args.question, guess: r.args.myGuess }))
}

export async function wake(q: Query, orgId: string, jobId: string, reason: 'needs-a-yes' | 'needs-answer' | 'waiting-for-helper', now: Date): Promise<void> {
  // Several things may have been asked together, and several helpers may still be working: it goes on after the last one.
  const ready = reason !== 'waiting-for-helper'
    ? await nothingWaits(q, orgId, jobId)
    : (await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "parentJobId" = $2 AND NOT "status" = ANY($3::text[]) LIMIT 1`, orgId, jobId, FINISHED)).length === 0
  if (!ready) return
  await q(
    `UPDATE "CoworkerJob" SET "status" = 'queued', "updatedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'waiting' AND "statusReason" = $3`,
    orgId, jobId, reason, now.toISOString(),
  )
}
