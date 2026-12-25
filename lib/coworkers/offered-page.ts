/**
 * The page a person offers in their own Chrome goes to one job: the one they picked in the add-on's window. Only a job the
 * person sits at can be picked or can take it. A job that something else started is never one of these, for it may have read
 * planted words, and nobody would see it go.
 */
import type { Query } from './db'
import { JOB_FAMILY } from './job-family'
import type { Person } from './passkeys'

const SITS = `j."parentJobId" IS NULL AND j."scheduleId" IS NULL AND j."mode" IS NULL AND j."mailStartId" IS NULL AND j."checkId" IS NULL AND NOT j."quiet"
  AND NOT EXISTS (SELECT 1 FROM "CoworkerCall" c WHERE c."organizationId" = j."organizationId" AND c."jobId" = j."id")`

export interface JobToPick { id: string; title: string }

/** The open jobs of this person that may get their page, the one used last on top. */
export const jobsToPick = (q: Query, who: Person): Promise<JobToPick[]> => q<JobToPick>(
  `SELECT j."id", left(COALESCE(j."title", j."goal"), 80) AS "title" FROM "CoworkerJob" j
   WHERE j."organizationId" = $1 AND j."userId" = $2 AND j."status" IN ('queued','planning','working','waiting','paused') AND ${SITS} ORDER BY j."updatedAt" DESC, j."id" LIMIT 10`, who.orgId, who.userId)

/** The job on top of this one, when the person sits at it. Null: nobody does. */
export async function satAt(q: Query, orgId: string, jobId: string): Promise<string | null> {
  const [top] = await q<{ id: string }>(`${JOB_FAMILY} SELECT j."id" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" IN (SELECT "id" FROM root) AND ${SITS}`, orgId, jobId)
  return top?.id ?? null
}
