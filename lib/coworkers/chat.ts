/**
 * What the person writes to a coworker after the job began (B03). The coworker reads it before its next step. The
 * engine may be run again from the start at any time, so the step at which a message is read is fixed the first time.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { attach, filesNote } from './files'
import { rememberKnown } from './gate'
import { labelOfTyped, labelRank } from './labels'
import type { Person } from './passkeys'
import { appendRecord } from './record'

export const MAX_MESSAGE = 8000
const MAX_MESSAGES = 200
const MORE_STEPS = 200
const JOB_DAYS = 7
const MAX_OPEN_JOBS = 20
const ENDED = ['done', 'stopped', 'failed']

export type SayResult = { ok: true; reopened: boolean } | { ok: false; why: 'empty' | 'no-such-job' | 'too-many-messages' | 'too-old' | 'too-many-jobs' | 'files-not-found' }

class NoFiles extends Error {}

/** Web addresses in what a person typed: a coworker may open exactly these without asking again. */
export function typedAddresses(text: string): string[] {
  const found = [...text.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)].map((m) => m[0].replace(/[.,;:!?)\]}।]+$/u, ''))
  return [...new Set(found.filter((a) => URL.canParse(a)))].slice(0, 100)
}

export async function say(db: CoworkerDb, who: Person, jobId: string, raw: string, now = new Date(), files: readonly string[] = []): Promise<SayResult> {
  const text = raw.trim()
  if (text === '' || text.length > MAX_MESSAGE) return { ok: false, why: 'empty' }
  return db.tx(async (q): Promise<SayResult> => {
    await q(`SELECT pg_advisory_xact_lock(7205, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
    const [job] = await q<{ status: string; skillId: string | null; method: string | null }>(
      `SELECT "status","skillId","method" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL FOR UPDATE`, who.orgId, jobId, who.userId)
    if (!job) return { ok: false, why: 'no-such-job' }
    if (job.skillId?.startsWith('shown:') && job.method === null) return { ok: false, why: 'too-old' }
    const said = await q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person'`, who.orgId, jobId)
    if (said.length >= MAX_MESSAGES) return { ok: false, why: 'too-many-messages' }
    const reopened = ENDED.includes(job.status)
    if (reopened) {
      const open = await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND NOT "status" = ANY($3::text[])`, who.orgId, who.userId, ENDED)
      if (open.length >= MAX_OPEN_JOBS) return { ok: false, why: 'too-many-jobs' }
    }
    const messageId = await addMessage(q, who.orgId, jobId, 'person', text, null, now)
    if (!(await attach(q, who, jobId, messageId, files))) throw new NoFiles() // takes the message back
    await rememberKnown(q, who.orgId, jobId, typedAddresses(text))
    await q(
      `UPDATE "CoworkerJob" SET "label" = GREATEST("label", $3::smallint), "deadlineAt" = $4::timestamptz, "updatedAt" = $5::timestamptz,
         "status" = CASE WHEN $6::boolean THEN 'queued' ELSE "status" END, "statusReason" = CASE WHEN $6::boolean THEN NULL ELSE "statusReason" END,
         "answer" = CASE WHEN $6::boolean THEN NULL ELSE "answer" END, "maxSteps" = CASE WHEN $6::boolean THEN "steps" + $7::int ELSE "maxSteps" END
       WHERE "organizationId" = $1 AND "id" = $2`,
      who.orgId, jobId, labelRank(files.length > 0 ? 'private' : labelOfTyped(text)), new Date(now.getTime() + JOB_DAYS * 86_400_000).toISOString(), now.toISOString(), reopened, MORE_STEPS,
    )
    await appendRecord(q, { orgId: who.orgId, event: 'person-said', jobId, actorId: who.userId, summary: text }, now)
    return { ok: true, reopened }
  }).catch((e: unknown) => { if (e instanceof NoFiles) return { ok: false, why: 'files-not-found' as const }; throw e })
}

/** `turn` null means not read yet. A coworker's answer is kept once per step, however often the engine runs. */
export async function addMessage(q: Query, orgId: string, jobId: string, role: 'person' | 'coworker' | 'note', text: string, turn: number | null, now: Date): Promise<string> {
  const id = randomUUID()
  await q(
    `INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt") VALUES ($1,$2,$3,$4,$5,$6::int,$7::timestamptz) ON CONFLICT DO NOTHING`,
    id, orgId, jobId, role, text, turn, now.toISOString(),
  )
  return id
}

export async function unread(q: Query, orgId: string, jobId: string): Promise<boolean> {
  return (await q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person' AND "turn" IS NULL LIMIT 1`, orgId, jobId)).length > 0
}

/**
 * The messages to read before step `turn`. `answer` is set (it may be empty) when the job was about to end: then an empty
 * outcome settles nothing, so a message that comes later still finds this step open.
 */
export async function hear(db: CoworkerDb, orgId: string, jobId: string, turn: number, answer: string | null, now = new Date()): Promise<string[]> {
  return db.tx(async (q) => {
    const [job] = await q<{ heard: number }>(`SELECT "heard" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, orgId, jobId)
    if (!job) return []
    if (turn > job.heard) {
      const fresh = await unread(q, orgId, jobId)
      if (fresh || answer === null) await q(`UPDATE "CoworkerJob" SET "heard" = $3::int WHERE "organizationId" = $1 AND "id" = $2`, orgId, jobId, turn)
      if (fresh) await q(`UPDATE "CoworkerMessage" SET "turn" = $3::int WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person' AND "turn" IS NULL`, orgId, jobId, turn)
      if (fresh && answer) await addMessage(q, orgId, jobId, 'coworker', answer, turn, now)
    }
    const rows = await q<{ id: string; text: string }>(`SELECT "id", "text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person' AND "turn" = $3::int ORDER BY "seq"`, orgId, jobId, turn)
    const out: string[] = []
    for (const r of rows) out.push(r.text + (await filesNote(q, orgId, jobId, r.id)))
    return out
  })
}
