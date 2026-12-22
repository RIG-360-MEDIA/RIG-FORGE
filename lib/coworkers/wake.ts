/** Putting a waiting job back in the line. A job waits for one reason at a time, and is only woken for that one. */
import type { Query } from './db'

export const FINISHED: readonly string[] = ['done', 'stopped', 'failed']

/** Nothing in this job is still with the person or being carried out. */
export async function nothingWaits(q: Query, orgId: string, jobId: string): Promise<boolean> {
  return (await q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" IN ('waiting','approved','running') LIMIT 1`, orgId, jobId)).length === 0
}

export async function helpersDone(q: Query, orgId: string, ids: readonly string[]): Promise<boolean> {
  const rows = await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) AND NOT "status" = ANY($3::text[])`, orgId, ids, FINISHED)
  return rows.length === 0
}

/** Helpers the job must still wait for. A result that was already read at its step stays read, whatever that helper does since. */
export async function openHelpers(q: Query, orgId: string, jobId: string, asked: ReadonlyArray<{ step: string; jobId: string }>): Promise<string[]> {
  const rows = await q<{ id: string }>(
    `SELECT a."id" FROM unnest($3::text[], $4::text[]) AS a("step", "id")
     WHERE NOT EXISTS (SELECT 1 FROM "CoworkerAction" r WHERE r."organizationId" = $1 AND r."jobId" = $2 AND r."requestKey" = a."step")
       AND EXISTS (SELECT 1 FROM "CoworkerJob" c WHERE c."organizationId" = $1 AND c."id" = a."id" AND c."parentJobId" = $2 AND NOT c."status" = ANY($5::text[]))`,
    orgId, jobId, asked.map((x) => x.step), asked.map((x) => x.jobId), FINISHED)
  return rows.map((r) => r.id)
}

export async function wake(q: Query, orgId: string, jobId: string, reason: 'needs-a-yes' | 'waiting-for-helper', now: Date): Promise<void> {
  // Several things may have been asked together, and several helpers may still be working: it goes on after the last one.
  const ready = reason === 'needs-a-yes'
    ? await nothingWaits(q, orgId, jobId)
    : (await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "parentJobId" = $2 AND NOT "status" = ANY($3::text[]) LIMIT 1`, orgId, jobId, FINISHED)).length === 0
  if (!ready) return
  await q(
    `UPDATE "CoworkerJob" SET "status" = 'queued', "updatedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'waiting' AND "statusReason" = $3`,
    orgId, jobId, reason, now.toISOString(),
  )
}
