/**
 * A job whose model may not go on stands still and asks its person, instead of ending. Two reasons: the money it may use is
 * used up, or its model may not read what the job holds now. Nothing was sent. It goes on when the person chooses another
 * model, when an admin raises the limit, or when a new month begins.
 */
import type { Query } from './db'
import { JOB_FAMILY, lockTree } from './job-family'
import { LABELS } from './labels'
import { coworkerFor } from './mates'
import { chooseModel } from './model-choice'
import type { DoorAnswer } from './model-door'
import { WHY_NOT, type ModelNo } from './model-rule'
import { monthOf, purses, rupees, type Purse, type Scope } from './money'
import { bellAdmins } from './notify'
import { appendRecord } from './record'
import { tellPerson } from './undo'
import { FINISHED } from './wake'

export const NEEDS_MONEY = 'needs-money'
export const NEEDS_MODEL = 'needs-other-model'
/** Another model could go on where this one may not. An identity document no model may read. */
const OTHER: readonly string[] = ['model-not-available', 'switched-off', 'not-for-you', 'private-content', 'work-content-not-allowed', 'not-tested-for-tools', 'not-tested-for-browser', 'not-tested-for-desktop'] satisfies ModelNo[]

export type Stands = { why: 'money'; scope: Scope | 'none' } | { why: 'model'; no: ModelNo } | { why: 'limit'; limit: 'money' | 'time' }
/** What the door said, when the job can wait for a person instead of ending. */
export function standsFor(said: DoorAnswer): Stands | null {
  if (said.ok) return null
  if (said.why === 'money-limit') return { why: 'money', scope: said.scope ?? 'none' }
  if (said.why === 'run-limit') return { why: 'limit', limit: said.limit ?? 'time' }
  return OTHER.includes(said.why) && !said.all ? { why: 'model', no: said.why as ModelNo } : null
}

/** A run that nobody watches does not wait for more money or time: it ends, and the next one comes at its time. */
export async function limitWords(q: Query, job: Pick<Job, 'id' | 'organizationId'>, limit: 'money' | 'time'): Promise<string> {
  const [r] = await q<{ micros: bigint | null; minutes: number | null }>(`${JOB_FAMILY} SELECT "mostMicros" AS "micros", "mostMinutes" AS "minutes" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" IN (SELECT "id" FROM root)`, job.organizationId, job.id)
  return `This run ended early: you allow each run at most ${limit === 'money' ? rupees(r?.micros ?? 0) : `${r?.minutes ?? 0} minutes of work`}. What it did until then stands here. Write to it when it should go on.`
}

interface Job { id: string; organizationId: string; userId: string; coworkerId: string; modelId: string | null; label: number }

/** The job is locked. Says what is wrong and what the person can do, once. */
export async function standStill(q: Query, job: Job, s: Exclude<Stands, { why: 'limit' }>, now: Date): Promise<void> {
  await q(`UPDATE "CoworkerJob" SET "status" = 'waiting', "statusReason" = $3, "leaseBy" = NULL, "leaseUntil" = NULL, "idleRuns" = GREATEST(0, "idleRuns" - 1), "updatedAt" = $4::timestamptz, "stands" = $5::jsonb WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id, s.why === 'money' ? NEEDS_MONEY : NEEDS_MODEL, now.toISOString(), JSON.stringify(s))
  const [name, other] = [await nameOf(q, job), await otherModel(q, job, now)]
  const text = s.why === 'money' ? await moneyWords(q, job, s.scope, other, now) : modelWords(name, s.no, other)
  const [last] = await q<{ text: string }>(`${JOB_FAMILY} SELECT "text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = (SELECT "id" FROM root) ORDER BY "seq" DESC LIMIT 1`, job.organizationId, job.id)
  if (last?.text !== text) await tellPerson(q, job, text, now)
  await appendRecord(q, { orgId: job.organizationId, event: 'job-stands-still', jobId: job.id, actorId: job.coworkerId, summary: s.why === 'money' ? `money limit (${s.scope})` : `${job.modelId ?? 'no model'}: ${s.no}` }, now)
}

async function nameOf(q: Query, job: Job): Promise<string> {
  const [m] = await q<{ name: string }>(`SELECT "name" FROM "CoworkerModel" WHERE "id" = $2 AND "organizationId" IN ($1, '*') ORDER BY ("organizationId" = $1) DESC LIMIT 1`, job.organizationId, job.modelId ?? '')
  return m?.name ?? 'Its model'
}
async function otherModel(q: Query, job: Job, now: Date): Promise<{ name: string; inside: boolean } | null> {
  const who = { orgId: job.organizationId, userId: job.userId }
  const c = await coworkerFor(q, who, job.coworkerId)
  const m = await chooseModel(q, who, { coworkerId: job.coworkerId, tools: c?.tools ?? [], label: LABELS[job.label] ?? 'identity', job: 'auto', now })
  return m.ok && m.modelId !== job.modelId ? m : null
}
function modelWords(name: string, no: ModelNo, other: { name: string } | null): string {
  const why = no === 'private-content' ? `This job holds private content now, and ${name} is outside our office. So the job stopped before ${name} could read it.` : `${name} cannot go on with this job. ${WHY_NOT[no]}`
  return `${why} ${other ? `Choose another model to go on, for example ${other.name}.` : 'No other model may do this job. An admin has to allow one.'}`
}
async function moneyWords(q: Query, job: Job, scope: Scope | 'none', other: { name: string; inside: boolean } | null, now: Date): Promise<string> {
  const p = (await purses(q, job, now)).find((x) => x.scope === scope)
  const what = scope === 'none' ? 'Your firm has not set a spending limit yet, so no outside model is asked.'
    : scope === 'job' ? `This job has used the money it may use (${rupees(p?.limit ?? 0)}).`
      : scope === 'user' ? `You have used your money for this month (${rupees(p?.limit ?? 0)}). It goes on by itself on the first of the month.`
        : 'Your firm has used its money for outside models this month. It goes on by itself on the first of the month.'
  return `${what} You can ask your admin for more${other?.inside ? `, or go on with ${other.name}, which costs nothing` : ''}.`
}

/** Most of a limit is used: said once for each limit and month, to the person whose job it is. Of the firm's money only admins read how much. */
export async function tellNear(q: Query, job: Pick<Job, 'id' | 'organizationId'>, near: readonly Purse[], now: Date): Promise<void> {
  for (const p of near) {
    // The person said themself how much one run may cost, and reads it when the run ends for it.
    if (p.own) continue
    const fresh = await q(`INSERT INTO "CoworkerMoneyNote" ("organizationId","scope","target","period","limitMicros","at") VALUES ($1,$2,$3,$4,$5::bigint,$6::timestamptz) ON CONFLICT DO NOTHING RETURNING 1 AS x`,
      job.organizationId, p.scope, p.target, p.scope === 'job' ? 'job' : monthOf(now).toISOString().slice(0, 7), p.limit, now.toISOString())
    if (fresh.length === 0) continue
    if (p.scope === 'firm') await bellAdmins(q, job.organizationId, 'Most of the money for AI models is used', `More than 80% of the ${rupees(p.limit)} for this month.`, now)
    else await tellPerson(q, job, p.scope === 'job' ? `This job has used more than 80% of the money it may use (${rupees(p.limit)}).` : `You have used more than 80% of your money for this month (${rupees(p.limit)}).`, now)
  }
}

const JOB_DAYS = 7
export interface Standing { /** Null: every firm. */ orgId: string | null; reason?: typeof NEEDS_MONEY | typeof NEEDS_MODEL; /** Only what stands still since before then. */ before?: Date; jobIds?: readonly string[] }
/** Puts jobs that stand still back in the line. They get their days again: they could not use them. */
export async function wakeStanding(q: Query, w: Standing, now: Date): Promise<number> {
  const reasons = w.reason ? [w.reason] : [NEEDS_MONEY, NEEDS_MODEL]
  const jobs = await q<{ id: string; organizationId: string }>(
    `SELECT "id","organizationId" FROM "CoworkerJob" WHERE ($1::text IS NULL OR "organizationId" = $1) AND "status" = 'waiting' AND "statusReason" = ANY($2::text[]) AND ($3::timestamptz IS NULL OR "updatedAt" < $3::timestamptz) AND ($4::text[] IS NULL OR "id" = ANY($4::text[])) ORDER BY "createdAt","id"`,
    w.orgId, reasons, w.before?.toISOString() ?? null, w.jobIds ? [...w.jobIds] : null)
  const found: Array<{ id: string; organizationId: string; top: string }> = []
  for (const j of jobs) found.push({ ...j, top: (await q<{ id: string }>(`${JOB_FAMILY} SELECT "id" FROM root`, j.organizationId, j.id))[0]?.id ?? j.id })
  // One family after the other, always in the same order: two admins may do this at once.
  found.sort((a, b) => (a.top < b.top ? -1 : a.top > b.top ? 1 : 0))
  let woken = 0
  for (const j of found) {
    await lockTree(q, j.organizationId, j.top)
    const went = await q(`UPDATE "CoworkerJob" SET "status" = 'queued', "statusReason" = NULL, "stands" = NULL, "notBefore" = NULL, "updatedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'waiting' AND "statusReason" = ANY($3::text[]) RETURNING "id"`, j.organizationId, j.id, reasons, now.toISOString())
    if (went.length === 0) continue
    woken += 1
    await q(`${JOB_FAMILY} UPDATE "CoworkerJob" SET "deadlineAt" = GREATEST("deadlineAt", $3::timestamptz) WHERE "organizationId" = $1 AND "id" IN (SELECT "id" FROM family) AND NOT "status" = ANY($4::text[])`, j.organizationId, j.id, new Date(now.getTime() + JOB_DAYS * 86_400_000).toISOString(), FINISHED)
  }
  return woken
}
/** A new month has new money. Called now and then by the worker. */
export const wakeForNewMonth = (q: Query, now: Date): Promise<number> => wakeStanding(q, { orgId: null, reason: NEEDS_MONEY, before: monthOf(now) }, now)
