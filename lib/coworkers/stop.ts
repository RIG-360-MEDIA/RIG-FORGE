/** Stopping a job with everything under it, and what a helper hands back when it ends. */
import type { CoworkerDb, Query } from './db'
import { addMessage } from './chat'
import { wipePictures } from './files'
import { appendRecord } from './record'
import { FINISHED } from './wake'

export const STOPPED_BY_PERSON = 'You stopped it.'
export const STOPPED_BY_LEAD = 'The coworker that leads the job stopped it.'
export const LEAD_ENDED = 'The job it was part of has ended.'

interface Stopped { id: string; parentJobId: string | null }

/** Nothing new starts under this job; what already went out stays in the record. Returns the jobs that were still open. */
export async function stopTree(q: Query, orgId: string, top: string, o: { reason: string; by: string; now: Date; /** Only when this person owns it. */ ownerId?: string }): Promise<Stopped[]> {
  const tree = `WITH RECURSIVE tree AS (
       SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND ($3::text IS NULL OR "userId" = $3)
       UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)`
  const owner = o.ownerId ?? null
  // A helper may be on its way in while we wait for a job's lock. Look again until nobody new turns up.
  for (let known = -1; ; ) {
    const held = await q(`${tree} SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" IN (SELECT "id" FROM tree) ORDER BY "createdAt", "id" FOR UPDATE`, orgId, top, owner)
    if (held.length === known) break
    known = held.length
  }
  const rows = await q<Stopped>(
    `${tree} UPDATE "CoworkerJob" SET "status" = 'stopped', "statusReason" = $5, "leaseBy" = NULL, "leaseUntil" = NULL, "updatedAt" = $4::timestamptz
     WHERE "organizationId" = $1 AND "id" IN (SELECT "id" FROM tree) AND NOT "status" = ANY($6::text[]) RETURNING "id","parentJobId"`,
    orgId, top, owner, o.now.toISOString(), o.reason, FINISHED,
  )
  // Nothing may be left asking for a yes or an answer, or waiting to be carried out.
  const dropped = await q<{ id: string; jobId: string; summary: string; hash: string }>(
    `UPDATE "CoworkerAction" SET "status" = 'cancelled', "reason" = 'job-stopped', "finishedAt" = $3::timestamptz
     WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]) AND "status" IN ('waiting','approved') RETURNING "id","jobId","summary","hash"`,
    orgId, rows.map((j) => j.id), o.now.toISOString(),
  )
  for (const a of dropped) await appendRecord(q, { orgId, event: 'cancelled', jobId: a.jobId, actionId: a.id, actorId: o.by, summary: a.summary, contentHash: a.hash }, o.now)
  for (const j of rows) await appendRecord(q, { orgId, event: 'job-stopped', jobId: j.id, actorId: o.by, summary: o.reason === STOPPED_BY_PERSON ? 'stopped by the person' : o.reason }, o.now)
  return rows
}

/** The person's Stop (B04). Helpers stop too. */
export async function stopJob(db: CoworkerDb, orgId: string, userId: string, jobId: string, now = new Date()): Promise<boolean> {
  return db.tx(async (q) => {
    const rows = await stopTree(q, orgId, jobId, { reason: STOPPED_BY_PERSON, by: userId, now, ownerId: userId })
    await wipePictures(q, orgId, jobId)
    if (!rows.some((j) => j.id === jobId)) return false
    await addMessage(q, orgId, jobId, 'note', STOPPED_BY_PERSON, null, now)
    return true
  })
}

/** Steps a helper did not use go back to the job that lent them. The asking job must be locked. */
export async function giveBack(q: Query, orgId: string, jobId: string): Promise<void> {
  const [c] = await q<{ parentJobId: string | null; left: number }>(
    `UPDATE "CoworkerJob" c SET "maxSteps" = GREATEST(1, c."steps") FROM "CoworkerJob" o WHERE c."organizationId" = $1 AND c."id" = $2 AND o."organizationId" = $1 AND o."id" = c."id"
     RETURNING c."parentJobId", o."maxSteps" - GREATEST(1, o."steps") AS "left"`, orgId, jobId)
  if (c?.parentJobId && c.left > 0) await q(`UPDATE "CoworkerJob" SET "maxSteps" = "maxSteps" + $3::int WHERE "organizationId" = $1 AND "id" = $2`, orgId, c.parentJobId, c.left)
}
