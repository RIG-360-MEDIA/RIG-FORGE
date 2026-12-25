/**
 * Who belongs together, and in which order they are locked. Everywhere the same: jobs first, the asking job before its
 * helpers, then an action, and the record of the firm last. Two that wait for each other would be thrown out by the database.
 */
import type { Query } from './db'

/** `root` is the job the person started ($2 may be any helper in it); `family` is that job and every helper. */
export const JOB_FAMILY = `WITH RECURSIVE up AS (
    SELECT "id","parentJobId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2
    UNION SELECT p."id", p."parentJobId" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1
  ), root AS (SELECT "id" FROM up WHERE "parentJobId" IS NULL
  ), family AS (
    SELECT "id" FROM root UNION SELECT c."id" FROM "CoworkerJob" c JOIN family f ON c."parentJobId" = f."id" WHERE c."organizationId" = $1)`

/** The job the person started, for that job or any helper in it. Null: there is no such job. */
export async function rootOf(q: Query, orgId: string, jobId: string): Promise<string | null> {
  return (await q<{ id: string }>(`${JOB_FAMILY} SELECT "id" FROM root`, orgId, jobId))[0]?.id ?? null
}

/** A job and all helpers under it. One may be on its way in while we wait, so it looks again until nobody new turns up. */
export async function lockTree(q: Query, orgId: string, top: string): Promise<void> {
  for (let known = -1; ; ) {
    const held = await q(
      `WITH RECURSIVE tree AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2
         UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
       SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" IN (SELECT "id" FROM tree) ORDER BY ("id" = $2) DESC, "createdAt", "id" FOR UPDATE`, orgId, top)
    if (held.length === known) return
    known = held.length
  }
}

/** The jobs a helper works for, the one the person started first. Before the helper itself is locked. */
export async function lockAbove(q: Query, orgId: string, jobId: string): Promise<void> {
  const above = await q<{ id: string }>(
    `WITH RECURSIVE up AS (SELECT "id","parentJobId", 0 AS n FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2
       UNION SELECT p."id", p."parentJobId", up.n + 1 FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1) SELECT "id" FROM up WHERE n > 0 ORDER BY n DESC`, orgId, jobId)
  for (const j of above) await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, orgId, j.id)
}
