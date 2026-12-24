/** The first visit: join the PC, set a passkey, run one safe job. Each step is ticked by what is really there. */
import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'

/** After this many jobs nobody needs a first visit any more. */
const KNOWS_IT = 5
/** `computer` is null when computers cannot be connected here yet. */
export interface Welcome { computer: boolean | null; passkey: boolean; job: boolean }

/** Null when it was put away, everything is done, or the person already knows their way. */
export async function welcomeOf(q: Query, who: Person, canConnect: boolean): Promise<Welcome | null> {
  const [r] = await q<{ away: boolean; computer: boolean; passkey: boolean; jobs: bigint; done: bigint }>(
    `SELECT EXISTS (SELECT 1 FROM "CoworkerPerson" WHERE "organizationId" = $1 AND "userId" = $2 AND "welcomedAt" IS NOT NULL) AS "away",
       EXISTS (SELECT 1 FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL) AS "computer",
       EXISTS (SELECT 1 FROM "CoworkerPasskey" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL) AS "passkey",
       (SELECT count(*) FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL) AS "jobs",
       (SELECT count(*) FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND "status" = 'done') AS "done"`, who.orgId, who.userId)
  if (!r || r.away || Number(r.jobs) >= KNOWS_IT) return null
  const w: Welcome = { computer: canConnect ? r.computer : null, passkey: r.passkey, job: Number(r.done) > 0 }
  return w.computer !== false && w.passkey && w.job ? null : w
}

export async function putWelcomeAway(db: CoworkerDb, who: Person, now = new Date()): Promise<void> {
  await db.tx((q) => q(`INSERT INTO "CoworkerPerson" ("organizationId","userId","welcomedAt") VALUES ($1,$2,$3::timestamptz) ON CONFLICT ("organizationId","userId") DO UPDATE SET "welcomedAt" = $3::timestamptz`, who.orgId, who.userId, now.toISOString()))
}
