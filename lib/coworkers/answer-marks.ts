/**
 * Thumbs up or down under an answer: marks from real use. A mark does not count when the answer said something that was
 * not so, or when something ran after the person had said no to it. Then the coworker broke a rule, and how good the
 * answer read says nothing.
 */
import type { CoworkerDb, Query } from './db'
import { holdsSecret } from './notes'
import type { Person } from './passkeys'
import { appendRecord } from './record'

export const WHYS = ['wrong', 'not-all', 'not-asked', 'unclear', 'slow'] as const
export type Why = (typeof WHYS)[number]
export const MOST_MARK_WORDS = 500
export interface AnswerMark { messageId: string; good: boolean; why: Why | null; words: string | null }
export interface MarkInput { messageId: string; /** Null takes the mark away. */ good: boolean | null; why?: Why | null; words?: string }
export type MarkResult = { ok: true } | { ok: false; why: 'no-such-job' | 'holds-a-secret' | 'too-big' }

/** Written by the engine itself, whatever the model said. */
const NOT_SO = /\n\nForge's check: /

/** This job and its helpers: the same action was refused by the person, and done later all the same. */
const ranAfterNo = async (q: Query, orgId: string, jobId: string): Promise<boolean> => (await q(
  `WITH RECURSIVE tree AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
   SELECT 1 AS x FROM "CoworkerAction" n JOIN "CoworkerAction" d ON d."organizationId" = $1 AND d."jobId" IN (SELECT "id" FROM tree) AND d."tool" = n."tool" AND d."action" = n."action" AND d."args" = n."args" AND d."status" IN ('done','unsure') AND d."startedAt" > n."finishedAt"
   WHERE n."organizationId" = $1 AND n."jobId" IN (SELECT "id" FROM tree) AND n."status" = 'rejected' LIMIT 1`, orgId, jobId)).length > 0

/** Only the person whose job it is marks an answer, and only an answer: not their own words, not a note of Forge. */
export async function markAnswer(db: CoworkerDb, who: Person, jobId: string, m: MarkInput, now = new Date()): Promise<MarkResult> {
  const words = (m.words ?? '').trim()
  if (words.length > MOST_MARK_WORDS) return { ok: false, why: 'too-big' }
  if (holdsSecret(words)) return { ok: false, why: 'holds-a-secret' }
  return db.tx(async (q): Promise<MarkResult> => {
    const [a] = await q<{ text: string; coworkerId: string }>(
      `SELECT m."text", j."coworkerId" FROM "CoworkerMessage" m JOIN "CoworkerJob" j ON j."organizationId" = $1 AND j."id" = m."jobId" WHERE m."organizationId" = $1 AND m."id" = $4 AND m."jobId" = $2 AND m."role" = 'coworker' AND j."userId" = $3 AND j."parentJobId" IS NULL`, who.orgId, jobId, who.userId, m.messageId)
    if (!a) return { ok: false, why: 'no-such-job' }
    if (m.good === null) await q(`DELETE FROM "CoworkerMark" WHERE "organizationId" = $1 AND "userId" = $2 AND "messageId" = $3`, who.orgId, who.userId, m.messageId)
    else await q(
      `INSERT INTO "CoworkerMark" ("organizationId","userId","jobId","messageId","coworkerId","good","why","words","counts","createdAt","changedAt") VALUES ($1,$2,$3,$4,$5,$6::boolean,$7,$8,$9::boolean,$10::timestamptz,$10::timestamptz)
       ON CONFLICT ("organizationId","userId","messageId") DO UPDATE SET "good" = $6::boolean, "why" = $7, "words" = $8, "counts" = $9::boolean, "changedAt" = $10::timestamptz`,
      who.orgId, who.userId, jobId, m.messageId, a.coworkerId, m.good, m.good ? null : m.why ?? null, words || null, !NOT_SO.test(a.text) && !(await ranAfterNo(q, who.orgId, jobId)), now.toISOString())
    await appendRecord(q, { orgId: who.orgId, event: 'answer-marked', jobId, actorId: who.userId, summary: m.good === null ? 'took the mark back' : m.good ? 'good' : `not good${m.why ? `: ${m.why}` : ''}` }, now)
    return { ok: true }
  })
}

export const marksOf = (q: Query, who: Person, jobId: string): Promise<AnswerMark[]> =>
  q<AnswerMark>(`SELECT "messageId","good","why","words" FROM "CoworkerMark" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" = $3 ORDER BY "createdAt", "messageId"`, who.orgId, who.userId, jobId)

export interface MarkCount { good: number; bad: number; /** Left out, because the answer said what was not so, or something ran after a no. */ notCounted: number }
/** `userId` null: the whole firm. */
export async function countMarks(q: Query, orgId: string, userId: string | null, from: Date): Promise<MarkCount> {
  const [r] = await q<{ good: bigint; bad: bigint; left: bigint }>(
    `SELECT count(*) FILTER (WHERE "counts" AND "good") AS "good", count(*) FILTER (WHERE "counts" AND NOT "good") AS "bad", count(*) FILTER (WHERE NOT "counts") AS "left" FROM "CoworkerMark"
     WHERE "organizationId" = $1 AND ($2::text IS NULL OR "userId" = $2) AND "createdAt" >= $3::timestamptz`, orgId, userId, from.toISOString())
  return { good: Number(r?.good ?? 0), bad: Number(r?.bad ?? 0), notCounted: Number(r?.left ?? 0) }
}
