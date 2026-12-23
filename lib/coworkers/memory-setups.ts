/**
 * Copies of what a coworker was given to know. Its instructions are kept with every job (see setup-kept.ts), so a thing the
 * person has forgotten can stand there long after they took it out of the coworker itself. One row serves many jobs: a job
 * lets go of it, and the last one takes it away. The next run of the job keeps a fresh one.
 */
import type { Query } from './db'
import { isRecord } from './words'

type Holds = (text: string) => boolean
interface Kept { hash: string; setup: string }

/** Only the instructions are the words of a person. The tools are Forge's own words, and would match half of all notes. */
function instructionsOf(setup: string): string {
  const read: unknown = JSON.parse(setup)
  return isRecord(read) && typeof read.instructions === 'string' ? read.instructions : ''
}
const holding = (rows: readonly Kept[], holds: Holds): string[] => rows.filter((r) => holds(instructionsOf(r.setup))).map((r) => r.hash)

/** The person's jobs that were set up with words like these. `raw`: the letters as typed, to open only what may hold it. */
export async function jobsSetUpWith(q: Query, who: { orgId: string; userId: string }, raw: readonly string[], holds: Holds): Promise<string[]> {
  const rows = await q<Kept>(
    `SELECT s."hash", s."setup" FROM "CoworkerSetup" s WHERE s."organizationId" = $1 AND EXISTS (SELECT 1 FROM unnest($3::text[]) w WHERE strpos(lower(s."setup"), w) > 0)
       AND EXISTS (SELECT 1 FROM "CoworkerJobSetup" u JOIN "CoworkerJob" j ON j."organizationId" = u."organizationId" AND j."id" = u."jobId" WHERE u."organizationId" = $1 AND u."hash" = s."hash" AND j."userId" = $2)`, who.orgId, who.userId, raw)
  const hashes = holding(rows, holds)
  return hashes.length === 0 ? [] : (await q<{ id: string }>(
    `SELECT DISTINCT j."id" FROM "CoworkerJobSetup" u JOIN "CoworkerJob" j ON j."organizationId" = u."organizationId" AND j."id" = u."jobId" WHERE u."organizationId" = $1 AND j."userId" = $2 AND u."hash" = ANY($3::text[])`, who.orgId, who.userId, hashes)).map((r) => r.id)
}

/** Only for a job that has ended. All its rows go, not one of them: the first must be the one it begins with. */
export async function dropSetups(q: Query, orgId: string, jobId: string, holds: Holds): Promise<void> {
  const hashes = holding(await q<Kept>(
    `SELECT DISTINCT s."hash", s."setup" FROM "CoworkerJobSetup" u JOIN "CoworkerSetup" s ON s."organizationId" = u."organizationId" AND s."hash" = u."hash" WHERE u."organizationId" = $1 AND u."jobId" = $2`, orgId, jobId), holds)
  if (hashes.length === 0) return
  await q(`DELETE FROM "CoworkerJobSetup" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, jobId)
  await q(`DELETE FROM "CoworkerSetup" s WHERE s."organizationId" = $1 AND s."hash" = ANY($2::text[]) AND NOT EXISTS (SELECT 1 FROM "CoworkerJobSetup" u WHERE u."organizationId" = $1 AND u."hash" = s."hash")`, orgId, hashes)
}

/** A coworker the person took away cannot be opened by them any more, so its words go here. */
export async function wipeRemovedMates(q: Query, who: { orgId: string; userId: string }, wipe: (text: string) => string): Promise<void> {
  for (const m of await q<{ id: string; name: string; does: string; instructions: string }>(`SELECT "id","name","does","instructions" FROM "CoworkerMate" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NOT NULL`, who.orgId, who.userId)) {
    const next = [wipe(m.name), wipe(m.does), wipe(m.instructions)] as const
    if (next[0] !== m.name || next[1] !== m.does || next[2] !== m.instructions) await q(`UPDATE "CoworkerMate" SET "name" = $4, "does" = $5, "instructions" = $6 WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, who.orgId, who.userId, m.id, ...next)
  }
}
