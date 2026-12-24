/**
 * Taking an answer back that was given on a card. Only while the job has not gone on: then the same question stands there
 * again, open. After that it is too late, and the person writes what should be different. What is finished never changes
 * its state, so the answered card is set aside and a new one with the same question takes its place.
 */
import { randomUUID } from 'node:crypto'

import { typedAddresses } from './coverage'
import type { CoworkerDb, Query } from './db'
import { knownHash } from './gate'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { isRecord } from './words'
import type { Part } from './memory-typed'
import { knownFrom } from './typed-known'
import { typedWords } from './typed-words'

/** The job stood still since the answer. `j`: its job, `a`: the question. */
const UNREAD = `a."tool" = 'person' AND a."status" = 'done' AND (jsonb_typeof(a."result"->'answers') = 'array' OR a."result"->>'done' IS NOT NULL) AND j."status" IN ('queued','waiting') AND (j."lastRunAt" IS NULL OR j."lastRunAt" <= a."finishedAt")`
const TREE = `WITH RECURSIVE tree AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)`

/** Marks a card whose answer was taken back. No step has such a name, so nothing ever reads it again. */
const ASIDE = '#back-'
export const NOT_TAKEN_BACK = `strpos(a."requestKey", '${ASIDE}') = 0`
const AGAIN_MS = 3 * 86_400_000

/** The questions in this job, its helpers' too, whose answer can still be taken back. */
export async function unreadAnswers(q: Query, who: Person, jobId: string): Promise<Set<string>> {
  const rows = await q<{ id: string }>(`${TREE} SELECT a."id" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = $1 AND j."id" = a."jobId" WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM tree) AND ${NOT_TAKEN_BACK} AND ${UNREAD}`, who.orgId, jobId, who.userId)
  return new Set(rows.map((r) => r.id))
}

/** The job row is locked first, as the runner does when it takes a job: reading the answer and taking it back cannot both happen. */
export async function takeAnswerBack(db: CoworkerDb, who: Person, jobId: string, actionId: string, now = new Date()): Promise<{ ok: true } | { ok: false; why: 'no-such-job' | 'already-read' }> {
  return db.tx(async (q): Promise<{ ok: true } | { ok: false; why: 'no-such-job' | 'already-read' }> => {
    const [mine] = await q<{ jobId: string }>(`${TREE} SELECT a."jobId" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."id" = $4 AND a."tool" = 'person' AND a."jobId" IN (SELECT "id" FROM tree)`, who.orgId, jobId, who.userId, actionId)
    if (!mine) return { ok: false, why: 'no-such-job' }
    await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, who.orgId, mine.jobId)
    const [a] = await q<{ result: unknown }>(`SELECT a."result" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = $1 AND j."id" = a."jobId" WHERE a."organizationId" = $1 AND a."id" = $2 AND ${NOT_TAKEN_BACK} AND ${UNREAD} FOR UPDATE OF a`, who.orgId, actionId)
    if (!a) return { ok: false, why: 'already-read' }
    await q(`UPDATE "CoworkerAction" SET "requestKey" = "requestKey" || '${ASIDE}' || "id" WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, actionId)
    await q(
      `INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","reason","createdAt","expiresAt","nowhere","asked","sameAs","toWhom","stepsLeft")
       SELECT $3, a."organizationId", a."jobId", left(a."requestKey", strpos(a."requestKey", '${ASIDE}') - 1), a."tool", a."action", a."risk", a."args", a."hash", a."summary", 'waiting', 'question', a."createdAt", $4::timestamptz, a."nowhere", a."asked", a."sameAs", a."toWhom", a."stepsLeft" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."id" = $2`,
      who.orgId, actionId, randomUUID(), new Date(now.getTime() + AGAIN_MS).toISOString())
    await q(`UPDATE "CoworkerJob" SET "status" = 'waiting', "statusReason" = CASE WHEN "status" = 'queued' THEN 'needs-a-yes' ELSE "statusReason" END, "updatedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, mine.jobId, now.toISOString())
    await forget(q, who.orgId, mine.jobId, a.result)
    await appendRecord(q, { orgId: who.orgId, event: 'answer-taken-back', jobId: mine.jobId, actionId, actorId: who.userId, summary: 'an answer that was not read yet' }, now)
    return { ok: true }
  })
}

/** An address or a word that stood only in the answer is no longer one the person gave. If in doubt it goes: then a card asks once more. */
async function forget(q: Query, orgId: string, jobId: string, result: unknown): Promise<void> {
  const r = isRecord(result) ? result : {}
  const given = [...(Array.isArray(r.answers) ? r.answers : []).filter(isRecord).map((x) => String(x.answer ?? '')), typeof r.words === 'string' ? r.words : ''].join('\n')
  const typed = (text: string): string[] => [...typedAddresses(text), ...typedWords(text)]
  const out = typed(given)
  if (out.length === 0) return
  const said = await q<{ text: string; parts: Part[] | null }>(`SELECT "goal" AS "text", "goalParts" AS "parts" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION ALL SELECT "text", "parts" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person'`, orgId, jobId)
  const still = new Set(said.flatMap((s) => knownFrom(s.text, s.parts)).map(knownHash))
  await q(`DELETE FROM "CoworkerKnownValue" WHERE "organizationId" = $1 AND "jobId" = $2 AND "valueHash" = ANY($3::text[])`, orgId, jobId, out.map(knownHash).filter((h) => !still.has(h)))
}
