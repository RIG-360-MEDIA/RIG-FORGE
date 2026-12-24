/**
 * "Just ask": a question beside a job. It gets its answer apart from the job: the engine never reads these rows, so the
 * coworker is not turned off its way and a replay stays the same. "How far are you?" is answered at once by code.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { isOff } from './off'
import type { Person } from './passkeys'

export const MAX_ASIDE = 2000
const MOST_SHOWN = 100
export interface AsideView { id: string; question: string; answer: string | null; state: 'waiting' | 'done' | 'failed'; byCode: boolean; at: Date }
export type AsideResult = { ok: true; id: string } | { ok: false; why: 'no-such-job' | 'not-running' | 'switched-off' | 'one-at-a-time' | 'too-big' }

/** `answer`: already known, so no model is asked. */
export async function askAside(db: CoworkerDb, who: Person, jobId: string, question: string, answer: string | null = null, now = new Date()): Promise<AsideResult> {
  const text = question.trim()
  if (text === '' || text.length > MAX_ASIDE) return { ok: false, why: 'too-big' }
  return db.tx(async (q): Promise<AsideResult> => {
    const [job] = await q<{ status: string; coworkerId: string }>(`SELECT "status","coworkerId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL`, who.orgId, jobId, who.userId)
    if (!job) return { ok: false, why: 'no-such-job' }
    if (!ASKABLE.includes(job.status)) return { ok: false, why: 'not-running' }
    if (answer === null && (await isOff(q, who.orgId, job.coworkerId, who.userId))) return { ok: false, why: 'switched-off' }
    const id = randomUUID()
    const made = await q(
      `INSERT INTO "CoworkerAside" ("id","organizationId","userId","jobId","question","answer","status","byCode","createdAt","answeredAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz,$10::timestamptz)
       ON CONFLICT ("organizationId","userId") WHERE "status" = 'waiting' DO NOTHING RETURNING "id"`,
      id, who.orgId, who.userId, jobId, text, answer, answer === null ? 'waiting' : 'done', answer !== null, now.toISOString(), answer === null ? null : now.toISOString())
    return made.length === 1 ? { ok: true, id } : { ok: false, why: 'one-at-a-time' }
  })
}

/** While a job runs or waits. After its end the coworker answers itself, as before. */
export const ASKABLE: readonly string[] = ['queued', 'planning', 'working', 'waiting', 'paused']

export async function asidesOf(q: Query, who: Person, jobId: string): Promise<AsideView[]> {
  const rows = await q<AsideView>(
    `SELECT "id","question","answer","status" AS "state","byCode","createdAt" AS "at" FROM "CoworkerAside" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" = $3 ORDER BY "createdAt" DESC, "id" DESC LIMIT ${MOST_SHOWN}`, who.orgId, who.userId, jobId)
  return rows.reverse()
}
