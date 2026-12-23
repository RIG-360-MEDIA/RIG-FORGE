/** Small things the person does in a talk: take back a message nobody has read, and put away the card of a job that stopped. */
import type { CoworkerDb } from './db'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { FINISHED } from './wake'

export type TakenBack = { ok: true; text: string } | { ok: false; why: 'no-such-job' | 'already-read' }

/**
 * Only while no coworker has read it, the helpers included: they all got a copy. The jobs are locked first, in the same
 * order as when a message is written or read, so reading it and taking it back cannot both happen.
 */
export async function takeBack(db: CoworkerDb, who: Person, jobId: string, messageId: string, now = new Date()): Promise<TakenBack> {
  return db.tx(async (q): Promise<TakenBack> => {
    const [job] = await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL FOR UPDATE`, who.orgId, jobId, who.userId)
    if (!job) return { ok: false, why: 'no-such-job' }
    const team = (await q<{ id: string }>(
      `WITH RECURSIVE tree AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "parentJobId" = $2
         UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
       SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" IN (SELECT "id" FROM tree) ORDER BY "createdAt", "id" FOR UPDATE`, who.orgId, jobId)).map((h) => h.id)
    const [m] = await q<{ text: string; createdAt: Date; drops: string[] | null; turn: number | null }>(`SELECT "text","createdAt","drops","turn" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "id" = $3 AND "role" = 'person'`, who.orgId, jobId, messageId)
    if (!m) return { ok: false, why: 'no-such-job' }
    // One that took a limit back, or stood in for an answer, has already changed something: it stays.
    const [used] = await q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]) AND "tool" = 'person' AND "status" = 'done' AND "finishedAt" = $3::timestamptz LIMIT 1`, who.orgId, [jobId, ...team], m.createdAt.toISOString())
    const copies = await q<{ id: string; turn: number | null }>(`SELECT "id","turn" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]) AND "role" = 'person' AND "createdAt" = $3::timestamptz AND strpos("text", $4) > 0`, who.orgId, team, m.createdAt.toISOString(), m.text)
    if (m.turn !== null || (m.drops ?? []).length > 0 || used || copies.some((c) => c.turn !== null)) return { ok: false, why: 'already-read' }
    await q(`DELETE FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 AND "messageId" = $3 AND "source" = 'person'`, who.orgId, jobId, messageId)
    await q(`DELETE FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) AND "turn" IS NULL`, who.orgId, [messageId, ...copies.map((c) => c.id)])
    await appendRecord(q, { orgId: who.orgId, event: 'person-took-back', jobId, actorId: who.userId, summary: 'a message that was not read yet' }, now)
    return { ok: true, text: m.text }
  })
}

/** "Stop here": nothing about the job changes, only the card goes. */
export async function putAway(db: CoworkerDb, who: Person, jobId: string, now = new Date()): Promise<boolean> {
  return db.tx(async (q) => (await q(
    `UPDATE "CoworkerJob" SET "endSeenAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL AND "status" = ANY($5::text[]) RETURNING "id"`, who.orgId, jobId, who.userId, now.toISOString(), FINISHED)).length === 1)
}
