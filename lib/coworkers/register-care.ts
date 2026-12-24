/** How careful a job must be with registers: whether it only looks, and whether text from outside may have led it. */
import type { Query } from './db'
import type { JobMode } from './job-mode'

export interface Care { /** What the job the person started may do at most. */ mode: JobMode | null; /** It, or a job it helps, has read text from outside. */ outside: boolean; label: number }
/** Asked about the job and every job above it. A job that is not there any more counts as one that needs care. */
export async function careOf(q: Query, orgId: string, jobId: string): Promise<Care> {
  const [c] = await q<{ mode: JobMode | null; outside: boolean | null; label: number | null }>(
    `WITH RECURSIVE up AS (SELECT "id","parentJobId","mode","sawOutsideText","label" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2
       UNION SELECT p."id", p."parentJobId", p."mode", p."sawOutsideText", p."label" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1)
     SELECT (SELECT "mode" FROM up WHERE "parentJobId" IS NULL) AS "mode", bool_or("sawOutsideText") AS "outside", max("label") FILTER (WHERE "id" = $2) AS "label" FROM up`, orgId, jobId)
  return { mode: c?.mode ?? null, outside: c?.outside ?? true, label: c?.label ?? 2 }
}
/** Such a job may put new rows in by itself. To change or close one it asks the person: a text it read may have told it to. */
export const asksToChange = (c: Care): boolean => c.outside || c.mode === 'watch' || c.mode === 'look'
/** It writes for the person alone, whatever anybody agrees to. */
export const onlyOwn = (c: Care): boolean => c.mode !== null
