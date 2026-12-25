/** A note that an admin keeps on purpose is not deleted before that ends, whoever asks. */
import type { Query } from './db'
import { holdsFast } from './keep'
import type { NoteDb } from './notes'

export const HOLD_SAYS = 'on-hold: an admin keeps this for now, so nobody can delete it. It can be deleted when that ends'

/**
 * Kept with the firm, with a person who wrote any version of it, or with a talk any version came from, also through a
 * helper. A deletion takes every version, so one is enough. Waits for a hold that is just being set.
 */
export async function noteHeld(q: Query, n: Pick<NoteDb, 'organizationId' | 'kind' | 'scope' | 'topic' | 'projectId' | 'userId'>): Promise<boolean> {
  await holdsFast(q, n.organizationId)
  return (await q(
    `WITH RECURSIVE v AS (SELECT o."userId", o."jobId" FROM "CoworkerNote" o WHERE o."organizationId" = $1 AND o."kind" = $2 AND o."scope" = $3 AND lower(o."topic") = lower($4) AND o."projectId" IS NOT DISTINCT FROM $5 AND ($3 <> 'me' OR o."userId" = $6)),
       up AS (SELECT "jobId" AS "id" FROM v WHERE "jobId" IS NOT NULL UNION SELECT j."parentJobId" FROM "CoworkerJob" j JOIN up ON up."id" = j."id" WHERE j."organizationId" = $1 AND j."parentJobId" IS NOT NULL)
     SELECT 1 AS x FROM "CoworkerHold" h WHERE h."organizationId" = $1 AND h."endedAt" IS NULL
       AND (h."scope" = 'firm' OR (h."scope" = 'person' AND h."target" IN (SELECT "userId" FROM v)) OR (h."scope" = 'job' AND h."target" IN (SELECT "id" FROM up))) LIMIT 1`,
    n.organizationId, n.kind, n.scope, n.topic, n.projectId, n.userId)).length > 0
}
