/**
 * Doing one line of the book again after a restore. Every line may be done twice, and may be about something that is not
 * there. It never touches another firm: the firm of the line is in every query.
 */
import { randomUUID } from 'node:crypto'

import type { Query } from './db'
import { FORGOT } from './memory-forget'
import { cutOff } from './person-leaves'
import { appendRecord } from './record'
import { endSignIns } from './sign-in'
import { stopTree } from './stop'
import { presentTables } from './tables'
import { takeSteps, takeTalk } from './take-away'

/** Who did it, in the record and in the confirmation, when a deletion is done again. */
export const AGAIN_BY = 'restore'
const RESTORED = 'It was deleted before, and is deleted again after an older copy was put back.'

/** `left`: it is still there, and somebody should know. */
export async function applyAgain(q: Query, l: { org: string; kind: string; ref: string; at: string }, o: { now: Date; forget?: (q: Query, orgId: string, noteId: string, now: Date) => Promise<void> }): Promise<'done' | 'nothing' | 'left'> {
  const { org, ref } = l
  const at = o.now.toISOString()
  const some = (rows: readonly unknown[]): 'done' | 'nothing' => (rows.length > 0 ? 'done' : 'nothing')
  switch (l.kind) {
    case 'job': case 'steps': {
      const [j] = await q<{ gone: boolean }>(`SELECT "stepsGoneAt" IS NOT NULL AS "gone" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "parentJobId" IS NULL`, org, ref)
      if (!j || (l.kind === 'steps' && j.gone)) return 'nothing'
      // In the copy it may still be open.
      await stopTree(q, org, ref, { reason: RESTORED, by: 'gate', now: o.now })
      const tables = await presentTables(q)
      return (await (l.kind === 'job' ? takeTalk(q, org, ref, { tables, wait: true }) : takeSteps(q, org, ref, o.now, { tables, wait: true }))) === true ? 'done' : 'left'
    }
    case 'file': return some(await q(`DELETE FROM "CoworkerFile" WHERE "organizationId" = $1 AND "id" = $2 RETURNING 1 AS x`, org, ref))
    case 'note': {
      // Only what the person had forgotten is looked for in the talks too. An old version may have been tidied up by itself.
      const forgotten = ref.startsWith(FORGOT)
      const id = forgotten ? ref.slice(FORGOT.length) : ref
      if ((await q(`SELECT 1 AS x FROM "CoworkerNote" WHERE "organizationId" = $1 AND "id" = $2`, org, id)).length === 0) return 'nothing'
      if (forgotten) await o.forget?.(q, org, id, o.now)
      await q(`DELETE FROM "CoworkerNote" WHERE "organizationId" = $1 AND "id" = $2`, org, id)
      return 'done'
    }
    case 'recipe': return some(await q(`DELETE FROM "CoworkerRecipe" WHERE "organizationId" = $1 AND "id" = $2 RETURNING 1 AS x`, org, ref))
    case 'register': return some(await q(`DELETE FROM "CoworkerRegister" WHERE "organizationId" = $1 AND "id" = $2 RETURNING 1 AS x`, org, ref))
    case 'register-row': {
      await q(`DELETE FROM "CoworkerRegisterChange" WHERE "organizationId" = $1 AND "rowId" = $2`, org, ref)
      return some(await q(`DELETE FROM "CoworkerRegisterRow" WHERE "organizationId" = $1 AND "id" = $2 RETURNING 1 AS x`, org, ref))
    }
    case 'schedule': return some(await q(`DELETE FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "id" = $2 RETURNING 1 AS x`, org, ref))
    case 'schedule-end': return some(await q(`UPDATE "CoworkerSchedule" SET "status" = 'ended', "statusReason" = 'restored', "nextAt" = NULL, "dueAt" = NULL WHERE "organizationId" = $1 AND "id" = $2 AND "status" <> 'ended' RETURNING 1 AS x`, org, ref))
    case 'mate': return some(await q(`UPDATE "CoworkerMate" SET "removedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "removedAt" IS NULL RETURNING 1 AS x`, org, ref, at))
    case 'passkey': return some(await q(`UPDATE "CoworkerPasskey" SET "removedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "removedAt" IS NULL RETURNING 1 AS x`, org, ref, at))
    case 'plugin': {
      if ((await q(`SELECT 1 AS x FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, org, ref)).length === 0) return 'nothing'
      await endSignIns(q, org, ref, o.now)
      return some(await q(`DELETE FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "id" = $2 RETURNING 1 AS x`, org, ref))
    }
    case 'caller': {
      await q(`UPDATE "CoworkerCall" SET "state" = 'dropped', "why" = 'ended' WHERE "organizationId" = $1 AND "callerId" = $2 AND "state" IN ('waits','held')`, org, ref)
      return some(await q(`UPDATE "CoworkerCaller" SET "status" = 'ended', "secret" = 'v1:gone', "changedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" <> 'ended' RETURNING 1 AS x`, org, ref, at))
    }
    case 'switch-off': case 'switch-on': {
      const [scope, target] = split(ref)
      return some(await (l.kind === 'switch-on' ? q(`DELETE FROM "CoworkerSwitch" WHERE "organizationId" = $1 AND "scope" = $2 AND "target" = $3 RETURNING 1 AS x`, org, scope, target)
        : q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ($1,$2,$3,'${AGAIN_BY}',$4::timestamptz) ON CONFLICT DO NOTHING RETURNING 1 AS x`, org, scope, target, at)))
    }
    case 'hold-on': case 'hold-off': {
      const [scope, rest] = split(ref)
      const parts = rest.split(':')
      const [by, kind, target] = [parts.pop() ?? '', parts.pop() ?? '', parts.join(':')]
      if (l.kind === 'hold-off') return some(await q(`UPDATE "CoworkerHold" SET "endedAt" = $4::timestamptz, "endedBy" = '${AGAIN_BY}' WHERE "organizationId" = $1 AND "scope" = $2 AND "target" = $3 AND "endedAt" IS NULL RETURNING 1 AS x`, org, scope, target, at))
      return some(await q(`INSERT INTO "CoworkerHold" ("id","organizationId","scope","target","why","byUserId","byAdmin","at") VALUES ($1,$2,$3,$4,'Set again after an older copy was put back.',$5,$6::boolean,$7::timestamptz) ON CONFLICT DO NOTHING RETURNING 1 AS x`, randomUUID(), org, scope, target, by, kind === 'admin', at))
    }
    case 'person': {
      const [next] = await q<{ id: string }>(`SELECT "id" FROM "User" WHERE "organizationId" = $1 AND "isActive" AND "role"::text IN ('SUPER_ADMIN','ADMIN') AND "id" <> $2 ORDER BY "role"::text DESC, "id" LIMIT 1`, org, ref)
      await cutOff(q, org, ref, { by: AGAIN_BY, senior: next?.id ?? null, handTo: {}, now: o.now })
      return 'done'
    }
    case 'firm': {
      // Only when something of it is there: then all of it goes again, by the same careful way as the first time.
      if ((await q(`SELECT 1 AS x FROM "CoworkerRecord" WHERE "organizationId" = $1 LIMIT 1`, org)).length === 0 && (await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 LIMIT 1`, org)).length === 0) return 'nothing'
      const done = `${l.at.replace(' ', 'T')}Z`
      await q(`UPDATE "CoworkerLeaving" SET "status" = 'called-off' WHERE "organizationId" = $1 AND "kind" = 'firm' AND "status" IN ('exporting','ready')`, org)
      await q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ($1,'all','all','${AGAIN_BY}',$2::timestamptz) ON CONFLICT DO NOTHING`, org, at)
      await q(`INSERT INTO "CoworkerLeaving" ("id","organizationId","kind","byUserId","status","askedAt","confirmedBy","confirmedAt") VALUES ($1,$2,'firm','${AGAIN_BY}','deleting',$3::timestamptz,'${AGAIN_BY}',$3::timestamptz) ON CONFLICT DO NOTHING`, randomUUID(), org, done)
      await appendRecord(q, { orgId: org, event: 'firm-goes', actorId: AGAIN_BY, summary: RESTORED }, o.now)
      return 'done'
    }
    default: return 'left'
  }
}
const split = (ref: string): [string, string] => [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)]
