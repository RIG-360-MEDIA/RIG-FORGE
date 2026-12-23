/**
 * Another model from the next step on (M09). The person writes a wish; the model door takes it up at the first question that
 * has no answer yet, and keeps at which question that was. So a job that is run again from the start changes at the same place.
 */
import type { Query } from './db'
import type { JobRow } from './gate'
import { lockAbove } from './job-family'
import { LABELS } from './labels'
import { findModel, type ListedModel } from './model-list'
import type { ModelSizes } from './model-size'
import { workRoom } from './model-size'
import { needsOf, WHY_NOT, whyNotModel, type ModelNo } from './model-rule'
import { appendRecord } from './record'
import { tellPerson } from './undo'

interface Wish { id: string; modelId: string; before: string | null; state: 'asked' | 'counts' | 'refused' | 'replaced'; room: number | null; userId: string }
type Job = JobRow & { modelId?: string | null }
export const LESS_ROOM = 'too-little-room'

/** Was the model changed at this very question? Then it is the same answer each time. */
export async function movedAt(q: Query, job: Pick<Job, 'id' | 'organizationId'>, requestKey: string): Promise<number | null> {
  const [w] = await q<{ room: number }>(`SELECT "room" FROM "CoworkerModelChange" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3 AND "state" IN ('counts','refused') AND "room" IS NOT NULL LIMIT 1`, job.organizationId, job.id, requestKey)
  return w?.room ?? null
}

/** The job is locked. `learn`: ask the machine first how much it reads. Null: nothing changes. */
export async function takeWish(q: Query, job: Job, requestKey: string, tools: readonly string[], sizes: ModelSizes | undefined, now: Date): Promise<{ learn: ListedModel } | { room: number } | null> {
  const [w] = await q<Wish>(`SELECT * FROM "CoworkerModelChange" WHERE "organizationId" = $1 AND "jobId" = $2 AND "state" = 'asked'`, job.organizationId, job.id)
  if (!w) return null
  const end = (state: Wish['state'], room: number | null, why: string | null): Promise<unknown> =>
    q(`UPDATE "CoworkerModelChange" SET "state" = $2, "requestKey" = $3, "room" = $4::int, "why" = $5, "before" = $6 WHERE "id" = $1`, w.id, state, room === null ? null : requestKey, room, why, job.modelId ?? null)
  if (w.modelId === job.modelId) { await end('replaced', null, null); return null }
  const m = await findModel(q, { orgId: job.organizationId, userId: job.userId }, w.modelId)
  // Allowed when it was asked for. Since then the job may have read something it may not see.
  const no = whyNotModel(m, { label: LABELS[job.label] ?? 'identity', needs: needsOf(tools) })
  if (no || !m) {
    await end('refused', null, no)
    await tellPerson(q, job, notMoved(m?.name ?? 'The model you chose', no ?? 'model-not-available'), now)
    return null
  }
  if (sizes && m.isPrivate && !sizes.asked(m)) return { learn: m }
  const room = workRoom(m, sizes?.known(m) ?? null)
  await end('counts', room, null)
  await q(`UPDATE "CoworkerJob" SET "modelBefore" = "modelId", "modelId" = $3, "modelBy" = 'change', "modelWhy" = 'You changed to it while the job was at work.', "awaySince" = NULL, "awayTries" = 0 WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id, w.modelId)
  await appendRecord(q, { orgId: job.organizationId, event: 'model-changed-in-job', jobId: job.id, actorId: w.userId, summary: `${job.modelId ?? 'none'} to ${w.modelId}` }, now)
  return { room }
}
/** The talk does not fit into the new model, however short it is made. The job stays with the one before. */
export async function takeBack(q: Query, job: { organizationId: string; id: string }, requestKey: string, now: Date): Promise<void> {
  await lockAbove(q, job.organizationId, job.id)
  await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, job.organizationId, job.id)
  const [w] = await q<Wish>(`UPDATE "CoworkerModelChange" SET "state" = 'refused', "why" = '${LESS_ROOM}' WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3 AND "state" = 'counts' RETURNING *`, job.organizationId, job.id, requestKey)
  if (!w) return
  const [m] = await q<{ name: string }>(`SELECT "name" FROM "CoworkerModel" WHERE "id" = $2 AND "organizationId" IN ($1, '*') ORDER BY ("organizationId" = $1) DESC LIMIT 1`, job.organizationId, w.modelId)
  await q(`UPDATE "CoworkerJob" SET "modelId" = $3, "modelBefore" = NULL, "modelWhy" = 'The one you chose reads too little for this talk.' WHERE "organizationId" = $1 AND "id" = $2 AND "modelId" = $4`, job.organizationId, job.id, w.before, w.modelId)
  await tellPerson(q, job, `${m?.name ?? 'The model you chose'} cannot take over: this talk is too long for it, also when it is made shorter. The job goes on with the model it had.`, now)
}
const notMoved = (name: string, no: ModelNo): string => `The job did not change to ${name}. ${WHY_NOT[no]}`

/** What a helper that starts now should follow: the wish of the person counts before the model the job still has. */
export async function wishedModel(q: Query, orgId: string, jobId: string): Promise<string | null> {
  return (await q<{ modelId: string }>(`SELECT "modelId" FROM "CoworkerModelChange" WHERE "organizationId" = $1 AND "jobId" = $2 AND "state" = 'asked'`, orgId, jobId))[0]?.modelId ?? null
}
