/**
 * The person changes their own repeating job: the words, the time, who does it. Their press is the yes. The skills part
 * has the same function with more fields (`standing-set.ts`); when both are together, that one is used and this file goes.
 */
import { z } from 'zod'

import type { Query } from './db'
import { coworkerFor } from './mates'
import type { Person } from './passkeys'
import { appendRecord, cutText } from './record'
import { MAX_GOAL, mayWorkOn } from './start'
import { nextTime, ruleInWords, ruleSchema } from './when'

export const editSchema = z.strictObject({ goal: z.string().trim().min(1).max(MAX_GOAL), rule: ruleSchema, coworkerId: z.string().max(60), modelId: z.string().max(200), projectId: z.string().max(60).nullable(), needsComputer: z.boolean() }).partial()
export type Edit = z.infer<typeof editSchema>
export type EditResult = { ok: true; when: string } | { ok: false; why: 'not-found' | 'no-such-coworker' | 'no-such-model' | 'no-such-project' | 'never-comes' | 'only-its-time' }
interface Row { kind: 'job' | 'deadlines'; goal: string; rule: unknown; coworkerId: string; modelId: string; projectId: string | null }

export async function editSchedule(q: Query, who: Person, id: string, e: Edit, now: Date): Promise<EditResult> {
  const [s] = await q<Row>(`SELECT * FROM "CoworkerSchedule" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "status" <> 'ended' FOR UPDATE`, id, who.orgId, who.userId)
  if (!s) return { ok: false, why: 'not-found' }
  if (s.kind === 'deadlines' && (e.goal !== undefined || e.coworkerId !== undefined)) return { ok: false, why: 'only-its-time' }
  const rule = e.rule ?? ruleSchema.safeParse(s.rule).data
  const next = rule && nextTime(rule, now)
  if (!rule || !next) return { ok: false, why: 'never-comes' }
  if (e.coworkerId !== undefined && !(await coworkerFor(q, who, e.coworkerId))) return { ok: false, why: 'no-such-coworker' }
  if (e.modelId !== undefined && (await q(`SELECT 1 AS x FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') AND "id" = $2 AND "enabled"`, who.orgId, e.modelId)).length === 0) return { ok: false, why: 'no-such-model' }
  if (e.projectId && !(await mayWorkOn(q, who, e.projectId))) return { ok: false, why: 'no-such-project' }
  // A paused one stays paused: changing it is not the same as turning it on.
  await q(
    `UPDATE "CoworkerSchedule" SET "goal" = $2, "rule" = $3::jsonb, "coworkerId" = $4, "modelId" = $5, "projectId" = $6, "needsComputer" = COALESCE($7::boolean, "needsComputer"),
       "nextAt" = CASE WHEN "status" = 'on' THEN $8::timestamptz ELSE "nextAt" END, "dueAt" = NULL, "faults" = 0 WHERE "id" = $1`,
    id, e.goal ?? s.goal, JSON.stringify(rule), e.coworkerId ?? s.coworkerId, e.modelId ?? s.modelId, e.projectId !== undefined ? e.projectId : s.projectId, e.needsComputer ?? null, next.toISOString())
  await appendRecord(q, { orgId: who.orgId, event: 'schedule-changed', jobId: null, actorId: who.userId, summary: `${ruleInWords(rule)}: ${cutText((e.goal ?? s.goal).replace(/\s+/g, ' '), 200)}` }, now)
  return { ok: true, when: ruleInWords(rule) }
}
