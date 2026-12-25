/**
 * Two questions for every run of a repeating job: did it run, and did it do the work? One that ends stuck every morning
 * has run each time and never helped. The program answers from what is stored; no model is asked.
 */
import type { Query } from './db'
import { makeOffer } from './offers'
import { handOver } from './standing'
import { STOPPED_BY_PERSON } from './stop'

/** `stopped`: the person stopped it, which says nothing about the work. */
export type Outcome = 'worked' | 'partly' | 'nothing-new' | 'stuck' | 'failed' | 'stopped'
export interface Ended { status: string; statusReason: string | null; outcome: string | null }

/** null while it is still open. */
export function outcomeOf(j: Ended): Outcome | null {
  if (j.status === 'failed') return 'failed'
  if (j.status === 'stopped') return j.statusReason === STOPPED_BY_PERSON ? 'stopped' : 'stuck'
  if (j.status !== 'done') return null
  return j.outcome === 'partly' || j.outcome === 'nothing-new' ? j.outcome : 'worked'
}

/** Call when a job ends as done. `left`: something was asked and is not done, by its own word or by its plan. `unread`: a page of an earlier run is still not read. */
export async function keepOutcome(q: Query, job: Parameters<typeof handOver>[1] & { userId: string }, left: boolean, now: Date, answer = '', unread = false): Promise<void> {
  const { outcome, goalMet } = await handOver(q, job, left, now, answer, unread)
  await q(`UPDATE "CoworkerJob" SET "outcome" = $3 WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id, outcome)
  if (!goalMet || !job.scheduleId) return
  // Only the person ends a standing task. The coworker's word goes on a card.
  const [s] = await q<{ doneWhen: string | null }>(`SELECT "doneWhen" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "status" <> 'ended'`, job.organizationId, job.scheduleId, job.userId)
  if (s?.doneWhen) await makeOffer(q, { orgId: job.organizationId, userId: job.userId }, { kind: 'goal-met', jobId: job.id, scheduleId: job.scheduleId, source: job.scheduleId, coworkerId: job.coworkerId, title: `Is this done? ${s.doneWhen}`, why: goalMet, body: {}, fromOutside: job.sawOutsideText, label: job.label }, now)
}

/**
 * Not counted: a run with `tried-again`. It broke before it did anything and the same turn was started once more within
 * minutes (`turns.ts`), so it is no bad day of its own, and nobody has to read it.
 * The last runs that say something, newest first, since the person last turned it on or changed it. */
export async function lastOutcomes(q: Query, orgId: string, scheduleId: string, many: number): Promise<Outcome[]> {
  const rows = await q<Ended>(
    `SELECT "status","statusReason","outcome" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "scheduleId" = $2 AND "parentJobId" IS NULL AND "outcome" IS DISTINCT FROM 'tried-again' AND NOT ("status" = 'stopped' AND "statusReason" IS NOT DISTINCT FROM $3)
       AND "createdAt" > COALESCE((SELECT "freshFrom" FROM "CoworkerSchedule" WHERE "id" = $2 AND "organizationId" = $1), '-infinity') ORDER BY "createdAt" DESC, "id" DESC LIMIT $4::int`,
    orgId, scheduleId, STOPPED_BY_PERSON, many)
  return rows.map(outcomeOf).filter((o) => o !== null)
}

const WELL: readonly Outcome[] = ['worked', 'nothing-new']
/** So many runs in a row did not do the work: why the repeating job is paused, or null to go on. */
export async function notWorking(q: Query, orgId: string, scheduleId: string, many: number): Promise<'failed-many-times' | 'stuck-many-times' | null> {
  const last = await lastOutcomes(q, orgId, scheduleId, many)
  if (last.length < many || last.some((o) => WELL.includes(o))) return null
  return last.every((o) => o === 'failed') ? 'failed-many-times' : 'stuck-many-times'
}
