/** What a job was given to remember, with the reason, and what it left behind: for "Used 3 things I remember" (SY10, R10). */
import type { CoworkerDb, Query } from './db'
import { MINE, TO_SHARE, type Scope } from './notes'
import type { Person } from './passkeys'

/** rule: given to every job. firm: a rule of the firm. words: fits the words of the job. phrase: one of its phrases was said. read: it came up in what the coworker read. asked: the coworker looked it up. */
export type WhyUsed = 'rule' | 'firm' | 'words' | 'phrase' | 'read' | 'asked'
export interface UsedNote { id: string; scope: Scope; topic: string; text: string; why: WhyUsed; at: Date }
export interface JobMemory { given: UsedNote[]; learned: Array<{ id: string; scope: Scope; topic: string; text: string; status: 'kept' | 'proposed'; /** For others too, and only its person may let them see it. */ toShare: boolean }> }

/** Remembers which job was given which note: the page shows it, and forgetting follows it. */
export async function usedBy(q: Query, orgId: string, jobId: string, notes: ReadonlyArray<{ id: string; why: WhyUsed }>, place: 'start' | 'search', now: Date): Promise<void> {
  if (notes.length === 0) return
  const fresh = await q<{ noteId: string }>(`INSERT INTO "CoworkerNoteUse" ("organizationId","jobId","noteId","place","at","why") SELECT $1, $2, n.id, $4, $5::timestamptz, n.why FROM unnest($3::text[], $6::text[]) AS n(id, why) ON CONFLICT DO NOTHING RETURNING "noteId"`, orgId, jobId, notes.map((n) => n.id), place, now.toISOString(), notes.map((n) => n.why))
  if (fresh.length > 0) await q(`UPDATE "CoworkerNote" SET "used" = "used" + 1, "usedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, orgId, fresh.map((f) => f.noteId), now.toISOString())
}

/** Only for the person's own job, helpers included. Null: not theirs. A note that is gone is not named. */
export async function usedIn(db: CoworkerDb, who: Person, jobId: string): Promise<JobMemory | null> {
  return db.tx(async (q) => {
    const tree = (await q<{ id: string }>(
      `WITH RECURSIVE t AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 UNION SELECT c."id" FROM "CoworkerJob" c JOIN t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1) SELECT "id" FROM t`, who.orgId, who.userId, jobId)).map((r) => r.id)
    if (tree.length === 0) return null
    const given = await q<UsedNote>(
      `SELECT DISTINCT ON (n."id") n."id", n."scope", n."topic", n."text", COALESCE(u."why", CASE WHEN u."place" = 'search' THEN 'asked' ELSE 'words' END) AS why, u."at" FROM "CoworkerNoteUse" u JOIN "CoworkerNote" n ON n."id" = u."noteId"
       WHERE ${MINE} AND u."organizationId" = $1 AND u."jobId" = ANY($3::text[]) AND n."kind" = 'fact' ORDER BY n."id", u."at"`, who.orgId, who.userId, tree)
    const learned = await q<JobMemory['learned'][number]>(
      `SELECT n."id", n."scope", n."topic", n."text", n."status", ${TO_SHARE} AS "toShare" FROM "CoworkerNote" n WHERE ${MINE} AND n."jobId" = ANY($3::text[]) AND n."kind" = 'fact' AND n."status" IN ('kept','proposed') AND n."writtenBy" IN ('coworker','learned') ORDER BY n."createdAt", n."id" LIMIT 50`, who.orgId, who.userId, tree)
    return { given: [...given].sort((a, b) => a.at.getTime() - b.at.getTime() || (a.id < b.id ? -1 : 1)), learned }
  })
}
