/**
 * What a check does to a model that a firm added itself: it goes on once everything went well. A check from before the key was
 * changed says nothing about the new key, so then another one is asked for. RIG's own models are never changed by a check.
 */
import { askCheck, type CheckRow } from './checks'
import type { Query } from './db'
import type { ModelChecked } from './model-checks'
import { appendRecord } from './record'
import { NEEDS_MODEL, wakeStanding } from './stand-still'

interface Row { name: string; addedBy: string | null; removedAt: Date | null; changedAt: Date | null; passedAt: Date | null; enabled: boolean }

export async function afterModelCheck(q: Query, c: CheckRow, result: unknown, now: Date): Promise<void> {
  if (c.kind !== 'model') return
  const [m] = await q<Row>(`SELECT "name","addedBy","removedAt","changedAt","passedAt","enabled" FROM "CoworkerModel" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, c.organizationId, c.target)
  if (!m?.addedBy || m.removedAt) return
  const r = result as ModelChecked
  if (m.changedAt && c.startedAt && c.startedAt < m.changedAt) {
    await askCheck(q, { orgId: c.organizationId, userId: c.userId }, 'model', c.target, now)
    return
  }
  if (r.ok) {
    await q(`UPDATE "CoworkerModel" SET "passedAt" = $3::timestamptz, "enabled" = true, "marks" = '{chat,tools}' WHERE "organizationId" = $1 AND "id" = $2`, c.organizationId, c.target, now.toISOString())
    if (!m.enabled) await wakeStanding(q, { orgId: c.organizationId, reason: NEEDS_MODEL }, now)
    if (!m.enabled) await appendRecord(q, { orgId: c.organizationId, event: 'model-passed', jobId: null, actorId: c.userId, summary: `${m.name}: its check went well, so it is on` }, now)
    return
  }
  // It worked with the old key and does not with the new one. Later faults of the service itself do not switch it off.
  const tried = (r.parts ?? []).some((p) => p.state === 'bad')
  if (m.enabled && tried && m.passedAt && m.changedAt && m.changedAt > m.passedAt) {
    await q(`UPDATE "CoworkerModel" SET "enabled" = false WHERE "organizationId" = $1 AND "id" = $2`, c.organizationId, c.target)
    await appendRecord(q, { orgId: c.organizationId, event: 'model-off', jobId: null, actorId: c.userId, summary: `${m.name}: it does not work with its new key` }, now)
  }
}
