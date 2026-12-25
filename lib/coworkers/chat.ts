/**
 * What the person writes to a coworker after the job began (B03). The coworker reads it before its next step. The
 * engine may be run again from the start at any time, so the step at which a message is read is fixed the first time.
 */
import { randomUUID } from 'node:crypto'

import { quick, type CoworkerDb, type Query } from './db'
import type { Said } from './engine'
import { attach, filesNote, givenFiles } from './files'
import { rememberKnown } from './gate'
import { labelOfTyped, labelRank } from './labels'
import { isOff } from './off'
import { noHidden } from './letters'
import { lookAgain, NOT_THESE, READ_SOMETHING } from './memory-again'
import { atMessage, momentNote } from './memory-moment'
import { partsOf } from './memory-typed'
import type { Person } from './passkeys'
import { WROTE_INSTEAD } from './tools-person'
import { appendRecord } from './record'
import { wakeStanding } from './stand-still'
import { knownFrom } from './typed-known'
import { setAside, tellAside } from './card-aside'
import { FINISHED, wake, wakeLead, UNREAD } from './wake'

export const MAX_MESSAGE = 8000
const MAX_MESSAGES = 200
const MORE_STEPS = 200
const HELPER_STEPS = 10
const JOB_DAYS = 7
const MAX_OPEN_JOBS = 20

export type SayResult = { ok: true; reopened: boolean } | { ok: false; why: 'empty' | 'no-such-job' | 'too-many-messages' | 'too-old' | 'steps-gone' | 'too-many-jobs' | 'files-not-found' | 'switched-off' }

class NoFiles extends Error {}
class NotSaid extends Error { constructor(readonly answer: SayResult) { super('not said') } }

export async function say(db: CoworkerDb, who: Person, jobId: string, raw: string, now = new Date(), files: readonly string[] = [], drops: readonly string[] = [], /** Spoken while the last answer was read aloud: so many letters of it were heard. */ heardTo: number | null = null, /** Which parts were typed, as the page saw it. */ parts?: unknown): Promise<SayResult> {
  return db.tx((q) => sayIn(q, who, jobId, raw, now, files, drops, heardTo, parts)).catch(noFiles)
}
const noFiles = (e: unknown): SayResult => { if (e instanceof NoFiles) return { ok: false, why: 'files-not-found' }; throw e }

async function sayIn(q: Query, who: Person, jobId: string, raw: string, now: Date, files: readonly string[], drops: readonly string[], heardTo: number | null = null, parts?: unknown): Promise<SayResult> {
  // What was pasted may hold orders nobody can see. The person would not know that they wrote them.
  const text = noHidden(raw).trim()
  if (text === '' || text.length > MAX_MESSAGE) return { ok: false, why: 'empty' }
  await q(`SELECT pg_advisory_xact_lock(7205, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
  const [job] = await q<{ status: string; coworkerId: string; skillId: string | null; method: string | null; stepsGone: boolean; heard: number }>(
    `SELECT "status","coworkerId","skillId","method","heard",("stepsGoneAt" IS NOT NULL OR EXISTS (SELECT 1 FROM "CoworkerLeaving" l WHERE l."organizationId" = $1 AND l."kind" = 'person' AND l."userId" = $3 AND l."askedAt" >= "CoworkerJob"."createdAt")) AS "stepsGone" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL FOR UPDATE`, who.orgId, jobId, who.userId)
  if (!job) return { ok: false, why: 'no-such-job' }
  // A job is read again from its first step. Without its steps it would do things a second time.
  if (job.stepsGone) return { ok: false, why: 'steps-gone' }
  if (await isOff(q, who.orgId, job.coworkerId, who.userId)) return { ok: false, why: 'switched-off' }
  if (job.skillId?.startsWith('shown:') && job.method === null) return { ok: false, why: 'too-old' }
  const said = await q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person'`, who.orgId, jobId)
  if (said.length >= MAX_MESSAGES) return { ok: false, why: 'too-many-messages' }
  // After a restore every open job stands still until its person writes again.
  const still = job.status === 'paused'
  const reopened = still || FINISHED.includes(job.status)
  if (reopened && !still) {
    const open = await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND NOT "status" = ANY($3::text[])`, who.orgId, who.userId, FINISHED)
    if (open.length >= MAX_OPEN_JOBS) return { ok: false, why: 'too-many-jobs' }
  }
  const aloud = heardTo === null ? null : await cutOff(q, who.orgId, jobId, heardTo)
  const messageId = await addMessage(q, who.orgId, jobId, 'person', text, reopened ? readAt(job) : null, now, drops)
  if (aloud) await q(`UPDATE "CoworkerMessage" SET "aloud" = $3 WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, messageId, aloud)
  if (!(await attach(q, who, jobId, messageId, files))) throw new NoFiles() // takes the message back
  const own = parts === undefined ? null : partsOf(raw, parts)
  const known = knownFrom(text, own)
  await rememberKnown(q, who.orgId, jobId, known)
  if (parts !== undefined) await q(`UPDATE "CoworkerMessage" SET "parts" = $3::jsonb WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, messageId, JSON.stringify(own))
  await atMessage(q, who, jobId, messageId, text, now)
  await q(
    `UPDATE "CoworkerJob" SET "label" = GREATEST("label", $3::smallint), "deadlineAt" = $4::timestamptz, "updatedAt" = $5::timestamptz,
       "status" = CASE WHEN $6::boolean THEN 'queued' ELSE "status" END, "statusReason" = CASE WHEN $6::boolean THEN NULL ELSE "statusReason" END,
       -- Somebody watches from here on, so what the person set for a run by itself no longer ends it.
       "mostMicros" = CASE WHEN $6::boolean THEN NULL ELSE "mostMicros" END, "mostMinutes" = CASE WHEN $6::boolean THEN NULL ELSE "mostMinutes" END,
       "answer" = CASE WHEN $6::boolean THEN NULL ELSE "answer" END, "shownBy" = CASE WHEN $6::boolean THEN NULL ELSE "shownBy" END, "maxSteps" = CASE WHEN $6::boolean THEN "steps" + $7::int ELSE GREATEST("maxSteps", "steps" + $8::int) END
     WHERE "organizationId" = $1 AND "id" = $2`,
    who.orgId, jobId, labelRank(files.length > 0 ? 'private' : labelOfTyped(text)), new Date(now.getTime() + JOB_DAYS * 86_400_000).toISOString(), now.toISOString(), reopened, MORE_STEPS, MORE_STEPS / 2,
  )
  const team = await tellHelpers(q, who.orgId, jobId, messageId, text, now, drops, known)
  // It stands still for money or for its model. It looks again, and says so again when nothing changed.
  await wakeStanding(q, { orgId: who.orgId, jobIds: [jobId, ...team] }, now)
  // The new words come first; the answer to them is read again before the job is done.
  await q(`UPDATE "CoworkerJob" SET "status" = 'queued', "statusReason" = NULL, "heldForCheck" = NULL WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'waiting' AND "statusReason" = 'being-checked'`, who.orgId, jobId)
  // After the helpers: one of them holds its own job while it waits for the record.
  await appendRecord(q, { orgId: who.orgId, event: 'person-said', jobId, actorId: who.userId, summary: text }, now)
  await closeQuestions(q, who, [jobId, ...team], now)
  if (!reopened) await setAside(q, who.orgId, [jobId, ...team], now)
  if (still) await q(`UPDATE "CoworkerJob" SET "status" = 'queued', "statusReason" = NULL, "updatedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) AND "status" = 'paused'`, who.orgId, team, now.toISOString())
  if (team.length > 0) await wakeLead(q, who.orgId, jobId, now)
  return { ok: true, reopened }
}

/** The coworker may not go on as if the person knew what was never read out. Kept with the message, so every later run tells the same. */
async function cutOff(q: Query, orgId: string, jobId: string, heardTo: number): Promise<string | null> {
  const [last] = await q<{ text: string | null }>(
    `SELECT COALESCE(j."answer", (SELECT m."text" FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" = $2 AND m."role" = 'coworker' ORDER BY m."seq" DESC LIMIT 1)) AS "text"
     FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" = $2`, orgId, jobId)
  const all = last?.text?.trim() ?? ''
  if (all === '' || heardTo >= all.length) return null
  const heard = all.slice(0, heardTo).replace(/\s+/g, ' ').trim()
  if (heard === '') return 'The person spoke before your last answer was read aloud, so they may not know what it says.'
  return `Your last answer was read aloud, and the person spoke before its end. They heard it only up to: "${heard.length > 160 ? '…' : ''}${heard.slice(-160)}". They may not know the rest.`
}

/**
 * What the person writes goes to everyone who is still working, not only to the one that leads. They all see the same
 * words, marked as sent to the whole team.
 */
async function tellHelpers(q: Query, orgId: string, jobId: string, messageId: string, text: string, now: Date, drops: readonly string[], known: readonly string[]): Promise<string[]> {
  const helpers = await q<{ id: string }>(
    `WITH RECURSIVE tree AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "parentJobId" = $2
       UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
     SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" IN (SELECT "id" FROM tree) AND NOT "status" = ANY($3::text[]) ORDER BY "createdAt", "id" FOR UPDATE`, orgId, jobId, FINISHED)
  const files = helpers.length > 0 ? await filesNote(q, orgId, jobId, messageId) : ''
  for (const h of helpers) {
    await addMessage(q, orgId, h.id, 'person', `The person wrote this to the whole team while you were working. Follow it where it touches your part:\n${text}${files}`, null, now, drops)
    await q(`UPDATE "CoworkerJob" SET "label" = GREATEST("label", (SELECT "label" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $3)) WHERE "organizationId" = $1 AND "id" = $2`, orgId, h.id, jobId)
    await rememberKnown(q, orgId, h.id, known)
    await giveSteps(q, orgId, jobId, h.id)
  }
  return helpers.map((h) => h.id)
}

/** A new wish is of no use to a helper with two steps left. It gets some of those the message brought, out of the leading job's own, and its time. */
async function giveSteps(q: Query, orgId: string, leadId: string, helperId: string): Promise<void> {
  const [x] = await q<{ more: number }>(
    `SELECT GREATEST(0, LEAST($4::int - (h."maxSteps" - h."steps"), (l."maxSteps" - l."steps") / 2))::int AS more FROM "CoworkerJob" h JOIN "CoworkerJob" l ON l."organizationId" = h."organizationId" AND l."id" = $2 WHERE h."organizationId" = $1 AND h."id" = $3`, orgId, leadId, helperId, HELPER_STEPS)
  await q(`UPDATE "CoworkerJob" h SET "maxSteps" = h."maxSteps" + $4::int, "deadlineAt" = GREATEST(h."deadlineAt", l."deadlineAt") FROM "CoworkerJob" l WHERE h."organizationId" = $1 AND h."id" = $3 AND l."organizationId" = $1 AND l."id" = $2`, orgId, leadId, helperId, x?.more ?? 0)
  if (x?.more) await q(`UPDATE "CoworkerJob" SET "maxSteps" = "maxSteps" - $3::int WHERE "organizationId" = $1 AND "id" = $2`, orgId, leadId, x.more)
}

/** Someone who writes instead of picking an answer has answered: the coworker reads the message and goes on. A yes card stays open, set aside. */
async function closeQuestions(q: Query, who: Person, jobIds: readonly string[], now: Date): Promise<void> {
  const closed = await q<{ id: string; jobId: string; summary: string; hash: string }>(
    `UPDATE "CoworkerAction" SET "status" = 'done', "result" = $3::jsonb, "finishedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]) AND "tool" = 'person' AND "status" = 'waiting'
     RETURNING "id","jobId","summary","hash"`, who.orgId, [...jobIds], JSON.stringify(WROTE_INSTEAD), now.toISOString())
  for (const a of closed) await appendRecord(q, { orgId: who.orgId, event: 'answered', jobId: a.jobId, actionId: a.id, actorId: who.userId, summary: `${a.summary} (answered with a message)`, contentHash: a.hash }, now)
  for (const id of new Set(closed.map((a) => a.jobId))) await wake(q, who.orgId, id, 'needs-a-yes', now)
}

/** `turn` null means not read yet. A coworker's answer is kept once per step, however often the engine runs. */
export async function addMessage(q: Query, orgId: string, jobId: string, role: 'person' | 'coworker' | 'note' | 'asks', text: string, turn: number | null, now: Date, drops: readonly string[] = []): Promise<string> {
  const id = randomUUID()
  await q(
    `INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt","drops") VALUES ($1,$2,$3,$4,$5,$6::int,$7::timestamptz,$8::text[]) ON CONFLICT DO NOTHING`,
    id, orgId, jobId, role, text, turn, now.toISOString(), [...drops],
  )
  return id
}

export async function unread(q: Query, orgId: string, jobId: string): Promise<boolean> {
  return (await q<{ is: boolean }>(`SELECT ${UNREAD('$1', '$2')} AS "is"`, orgId, jobId))[0]?.is ?? false
}

/** Mostly nobody wrote and nothing was read that memory could know more of: then the place is marked in one trip. A message of this very moment is read at the next place. */
async function nothingNew(q: Query, orgId: string, jobId: string, place: number): Promise<boolean> {
  return (await q(
    `UPDATE "CoworkerJob" j SET "heard" = $3::int WHERE j."organizationId" = $1 AND j."id" = $2 AND j."heard" < $3::int AND NOT ${UNREAD('$1', '$2')} AND NOT ${READ_SOMETHING}
       AND NOT EXISTS (SELECT 1 FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" = $2 AND a."asideAt" IS NOT NULL AND a."asideTold" IS NULL AND a."status" NOT IN ('waiting','approved','running')) RETURNING 1 AS x`,
    orgId, jobId, place, NOT_THESE)).length > 0
}

/**
 * The messages to read at this place of the talk (see `before` and `between` in engine.ts). `answer` is set (it may be empty) when the job was about to end: then an empty
 * outcome settles nothing, so a message that comes later still finds this place open.
 */
export async function hear(db: CoworkerDb, orgId: string, jobId: string, place: number, answer: string | null, now = new Date()): Promise<Said[]> {
  if (answer === null && (await nothingNew(quick(db), orgId, jobId, place))) return []
  return db.tx(async (q) => {
    const [job] = await q<{ heard: number }>(`SELECT "heard" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, orgId, jobId)
    if (!job) return []
    if (place > job.heard) {
      await tellAside(q, orgId, jobId, now)
      if (answer === null) await lookAgain(q, orgId, jobId, now)
      const fresh = await unread(q, orgId, jobId)
      if (fresh || answer === null) await q(`UPDATE "CoworkerJob" SET "heard" = $3::int WHERE "organizationId" = $1 AND "id" = $2`, orgId, jobId, place)
      if (fresh) await q(`UPDATE "CoworkerMessage" SET "turn" = $3::int WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" IN ('person','asks','news') AND "turn" IS NULL`, orgId, jobId, place)
      if (fresh && answer) await addMessage(q, orgId, jobId, 'coworker', answer, place, now)
    }
    const rows = await q<{ id: string; text: string; createdAt: Date; role: string; drops: string[] | null; aloud: string | null; extra: string | null; news: { step: string | null; state: 'done' | 'failed' | 'unsure'; undone?: boolean; again?: boolean; aside?: boolean } | null }>(`SELECT "id", "text", "createdAt", "role", "drops", "news", "aloud", "extra" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" IN ('person','asks','news') AND "turn" = $3::int ORDER BY "seq"`, orgId, jobId, place)
    const out: Said[] = []
    // It had stopped in the middle of its turn. What it said then stands right after this place, and was written first.
    const [mine] = rows.length > 0 && place % 2 === 1 ? await q<{ text: string }>(
      `SELECT "text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'coworker' AND "turn" = $3::int + 1
         AND "seq" < (SELECT min("seq") FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" IN ('person','asks','news') AND "turn" = $3::int) ORDER BY "seq" DESC LIMIT 1`, orgId, jobId, place) : []
    for (const r of rows) out.push({ text: r.text, more: momentNote(r.extra) + (await filesNote(q, orgId, jobId, r.id)) + (r.aloud ? `\n\n(${r.aloud})` : ''), files: await givenFiles(q, orgId, jobId, r.id), at: r.createdAt, ...(r.role === 'asks' ? { from: 'coworker' as const } : {}), ...(r.news ? { news: r.news } : {}), ...(r.drops?.length ? { drops: r.drops } : {}) })
    return mine ? out.map((x, i) => (i === 0 ? { ...x, mine: mine.text } : x)) : out
  })
}

/** A place is only marked as heard without a message when the job went on there. A changed rule may see its end earlier than it was. */
export async function wentOn(q: Query, orgId: string, jobId: string, place: number): Promise<boolean> {
  const [job] = await q<{ heard: number }>(`SELECT "heard" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, orgId, jobId)
  return (job?.heard ?? 0) >= place
}

/** The steps of one turn that stand in the record already. */
export async function begunIn(q: Query, orgId: string, jobId: string, turn: number): Promise<string[]> {
  return (await q<{ requestKey: string }>(`SELECT "requestKey" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" LIKE $3 ORDER BY 1`, orgId, jobId, `t${turn}c%`)).map((r) => r.requestKey)
}

/**
 * Where the first words after the end of a job are read. It stopped in the middle of a turn, with steps of that turn not
 * begun: they are read before anything of it goes on. Null: at the next place, as always.
 */
export const readAt = (job: { heard: number }): number | null => (job.heard % 2 === 1 ? job.heard : null)

export async function keepLimits(q: Query, orgId: string, rootId: string, limits: readonly string[], now: Date): Promise<void> {
  for (const [i, l] of limits.entries()) {
    // One that was taken back stays so when an older step is run again.
    await q(`INSERT INTO "CoworkerLimit" ("id","organizationId","jobId","quote","createdAt") VALUES ($1,$2,$3,$4,$5::timestamptz) ON CONFLICT ("organizationId","jobId",md5("quote")) DO NOTHING`, randomUUID(), orgId, rootId, l, new Date(now.getTime() + i).toISOString())
  }
}

/** The person takes a limit back. The coworkers hear it as a message, at a fixed place, like all else the person says. */
export async function dropLimit(db: CoworkerDb, who: Person, jobId: string, limitId: string, now = new Date()): Promise<SayResult> {
  return db.tx(async (q): Promise<SayResult> => {
    const [l] = await q<{ quote: string }>(
      `UPDATE "CoworkerLimit" l SET "goneAt" = $5::timestamptz FROM "CoworkerJob" j WHERE l."organizationId" = $1 AND l."jobId" = $2 AND l."id" = $3 AND l."goneAt" IS NULL AND j."id" = l."jobId" AND j."organizationId" = $1 AND j."userId" = $4 RETURNING l."quote"`,
      who.orgId, jobId, limitId, who.userId, now.toISOString())
    if (!l) return { ok: false, why: 'no-such-job' }
    const r = await sayIn(q, who, jobId, `You no longer have to keep to this: "${l.quote}"`, now, [], [l.quote])
    // The coworkers cannot be told: then the limit stays, so both sides still agree on it.
    if (!r.ok) throw new NotSaid(r)
    return r
  }).catch((e: unknown) => { if (e instanceof NotSaid) return e.answer; throw e })
}
