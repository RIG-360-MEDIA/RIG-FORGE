/**
 * How long a firm keeps things (S13), and "keep this" for what must not go. An admin sets the times within limits; whoever
 * makes a time shorter first reads how much would go. The deleting itself is done by the worker, see keep-run.ts.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { isAdmin } from './staff'
import { FINISHED } from './wake'

/** Null: talks until someone deletes them; files as long as their talk. */
export interface KeepTimes { talkDays: number | null; stepDays: number; pictureDays: number; fileDays: number | null; recordDays: number }
export const KEEP: Readonly<KeepTimes> = { talkDays: null, stepDays: 180, pictureDays: 1, fileDays: null, recordDays: 3 * 365 }
export const KEEP_LIMITS: Readonly<Record<keyof KeepTimes, readonly [number, number]>> = { talkDays: [30, 3650], stepDays: [7, 3650], pictureDays: [1, 90], fileDays: [7, 3650], recordDays: [365, 3650] }
export const DAY_MS = 86_400_000

export interface WouldGo { talks: number; steps: number; pictures: number; files: number; lines: number }
export interface HoldView { id: string; scope: HoldScope; target: string; name: string; why: string; by: string; at: Date; mine: boolean }
export type HoldScope = 'job' | 'person' | 'firm'
export type KeepFailure = 'not-allowed' | 'not-found' | 'out-of-range' | 'content-changed' | 'empty' | 'still-open' | 'on-hold'
type Out<T = object> = Promise<({ ok: true } & T) | { ok: false; why: KeepFailure }>
const no = (why: KeepFailure): { ok: false; why: KeepFailure } => ({ ok: false, why })

export async function keepTimes(q: Query, orgId: string): Promise<KeepTimes> {
  const [k] = await q<KeepTimes>(`SELECT "talkDays","stepDays","pictureDays","fileDays","recordDays" FROM "CoworkerKeep" WHERE "organizationId" = $1`, orgId)
  return k ?? KEEP
}
export const inRange = (t: KeepTimes): boolean => (Object.keys(KEEP_LIMITS) as Array<keyof KeepTimes>).every((k) => {
  const v = t[k]
  return v === null ? KEEP[k] === null : Number.isInteger(v) && v >= KEEP_LIMITS[k][0] && v <= KEEP_LIMITS[k][1]
})

/** Something of this job, or of anyone it belongs to, is kept on purpose. `j` is the job in the query, `$1` the firm. */
export const HELD = (j: string): string => `EXISTS (SELECT 1 FROM "CoworkerHold" h WHERE h."organizationId" = $1 AND h."endedAt" IS NULL AND (h."scope" = 'firm' OR (h."scope" = 'person' AND h."target" = ${j}."userId") OR (h."scope" = 'job' AND h."target" = ${j}."id")))`
/** A deletion and a new hold wait for each other, so a hold set in time always counts. */
export const holdsFast = (q: Query, orgId: string, alone = false): Promise<unknown> => q(`SELECT ${alone ? 'pg_advisory_xact_lock' : 'pg_advisory_xact_lock_shared'}(7270, hashtext($1))::text`, orgId)
export async function onHold(q: Query, orgId: string, who: { userId: string } | { firm: true }): Promise<boolean> {
  return (await q(`SELECT 1 AS x FROM "CoworkerHold" h WHERE h."organizationId" = $1 AND h."endedAt" IS NULL AND ($2::boolean OR h."scope" = 'firm' OR (h."scope" = 'person' AND h."target" = $3)) LIMIT 1`, orgId, 'firm' in who, 'firm' in who ? null : who.userId)).length > 0
}

/** The screen pictures of a job: what a computer sent, not what a person gave or a coworker made. */
export const IS_PICTURE = `(f."source" = 'computer' AND f."type" IN ('png','jpg'))`
const ENDED_JOB = `j."organizationId" = $1 AND j."parentJobId" IS NULL AND j."status" = ANY($2::text[])`

export const cutoffs = (t: KeepTimes, now: Date): Record<keyof KeepTimes, string | null> => {
  const at = (days: number | null): string | null => (days === null ? null : new Date(now.getTime() - days * DAY_MS).toISOString())
  return { talkDays: at(t.talkDays), stepDays: at(t.stepDays), pictureDays: at(t.pictureDays), fileDays: at(t.fileDays), recordDays: at(t.recordDays) }
}

/** What the next clean-up would take with these times. Numbers only. */
export async function wouldGo(q: Query, orgId: string, t: KeepTimes, now: Date): Promise<WouldGo> {
  const c = cutoffs(t, now)
  const [n] = await q<WouldGo>(
    `SELECT (SELECT count(*)::int FROM "CoworkerJob" j WHERE ${ENDED_JOB} AND j."checkId" IS NULL AND j."updatedAt" < $3::timestamptz AND NOT ${HELD('j')}) AS "talks",
       (SELECT count(*)::int FROM "CoworkerJob" j WHERE ${ENDED_JOB} AND j."checkId" IS NULL AND j."updatedAt" < $4::timestamptz AND j."stepsGoneAt" IS NULL AND NOT ${HELD('j')}) AS "steps",
       (SELECT count(*)::int FROM "CoworkerFile" f JOIN "CoworkerJob" j ON j."id" = f."jobId" WHERE ${ENDED_JOB} AND f."goneAt" IS NULL AND octet_length(f."bytes") > 0 AND ${IS_PICTURE} AND f."createdAt" < $5::timestamptz AND NOT ${HELD('j')}) AS "pictures",
       (SELECT count(*)::int FROM "CoworkerFile" f JOIN "CoworkerJob" j ON j."id" = f."jobId" WHERE ${ENDED_JOB} AND f."goneAt" IS NULL AND octet_length(f."bytes") > 0 AND NOT ${IS_PICTURE} AND f."createdAt" < $6::timestamptz AND NOT ${HELD('j')}) AS "files",
       (SELECT count(*)::int FROM "CoworkerRecord" r WHERE r."organizationId" = $1 AND r."at" < $7::timestamptz) AS "lines"`, orgId, FINISHED, c.talkDays, c.stepDays, c.pictureDays, c.fileDays, c.recordDays)
  return n!
}

export class Keep {
  private readonly now: () => Date
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  /** Everyone in the firm may read how long things are kept. */
  async show(who: Person): Promise<{ admin: boolean; times: KeepTimes; own: boolean; usual: KeepTimes; limits: typeof KEEP_LIMITS; holds: HoldView[] }> {
    return this.cfg.db.tx(async (q) => {
      const admin = await isAdmin(q, who)
      const own = (await q(`SELECT 1 AS x FROM "CoworkerKeep" WHERE "organizationId" = $1`, who.orgId)).length > 0
      const rows = await q<{ id: string; scope: HoldScope; target: string; why: string; byUserId: string; at: Date; by: string | null; person: string | null }>(
        `SELECT h.*, (SELECT u."name" FROM "User" u WHERE u."id" = h."byUserId" AND u."organizationId" = $1) AS "by", (SELECT u."name" FROM "User" u WHERE h."scope" = 'person' AND u."id" = h."target" AND u."organizationId" = $1) AS "person"
         FROM "CoworkerHold" h WHERE h."organizationId" = $1 AND h."endedAt" IS NULL AND ($3::boolean OR h."byUserId" = $2) ORDER BY h."at" DESC, h."id" LIMIT 500`, who.orgId, who.userId, admin)
      const name = (h: (typeof rows)[number]): string => (h.scope === 'firm' ? 'The whole company' : h.scope === 'person' ? `Everything of ${h.person ?? 'someone who left'}` : `Job ${h.target.slice(0, 8)}`)
      return { admin, times: await keepTimes(q, who.orgId), own, usual: KEEP, limits: KEEP_LIMITS, holds: rows.map((h) => ({ id: h.id, scope: h.scope, target: h.target, name: name(h), why: h.why, by: h.by ?? 'Someone who left', at: h.at, mine: h.byUserId === who.userId })) }
    })
  }

  preview(who: Person, t: KeepTimes): Out<{ go: WouldGo }> {
    return this.cfg.db.tx(async (q) => (!(await isAdmin(q, who)) ? no('not-allowed') : !inRange(t) ? no('out-of-range') : { ok: true as const, go: await wouldGo(q, who.orgId, t, this.now()) }))
  }

  /** `seen`: what the admin read would go. If more would go by now, they read it again first. */
  set(who: Person, t: KeepTimes, seen: WouldGo): Out {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return no('not-allowed')
      if (!inRange(t)) return no('out-of-range')
      const go = await wouldGo(q, who.orgId, t, this.now())
      if ((Object.keys(go) as Array<keyof WouldGo>).some((k) => go[k] > seen[k])) return no('content-changed')
      await q(
        `INSERT INTO "CoworkerKeep" ("organizationId","talkDays","stepDays","pictureDays","fileDays","recordDays","changedBy","changedAt") VALUES ($1,$2::int,$3::int,$4::int,$5::int,$6::int,$7,$8::timestamptz)
         ON CONFLICT ("organizationId") DO UPDATE SET "talkDays" = $2::int, "stepDays" = $3::int, "pictureDays" = $4::int, "fileDays" = $5::int, "recordDays" = $6::int, "changedBy" = $7, "changedAt" = $8::timestamptz`,
        who.orgId, t.talkDays, t.stepDays, t.pictureDays, t.fileDays, t.recordDays, who.userId, this.now().toISOString())
      await appendRecord(q, { orgId: who.orgId, event: 'keep-changed', actorId: who.userId, summary: `talks ${t.talkDays ?? 'until deleted'}, steps ${t.stepDays}, pictures ${t.pictureDays}, files ${t.fileDays ?? 'with the talk'}, record ${t.recordDays} days` }, this.now())
      return { ok: true as const }
    })
  }

  /** An admin may keep any job, a person or the whole firm. Everyone may keep a job of their own. */
  hold(who: Person, a: { scope: HoldScope; target: string; why: string }): Out<{ id: string }> {
    return this.cfg.db.tx(async (q) => {
      const admin = await isAdmin(q, who)
      if (!admin && a.scope !== 'job') return no('not-allowed')
      await holdsFast(q, who.orgId, true)
      const found = a.scope === 'firm' ? [{}] : a.scope === 'person' ? await q(`SELECT 1 AS x FROM "User" WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, a.target)
        : await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND ($3::boolean OR "userId" = $4)`, who.orgId, a.target, admin, who.userId)
      if (found.length === 0) return no('not-found')
      const [target, id] = [a.scope === 'firm' ? who.orgId : a.target, randomUUID()]
      const made = await q<{ id: string }>(`INSERT INTO "CoworkerHold" ("id","organizationId","scope","target","why","byUserId","byAdmin","at") VALUES ($1,$2,$3,$4,$5,$6,$7::boolean,$8::timestamptz) ON CONFLICT DO NOTHING RETURNING "id"`, id, who.orgId, a.scope, target, a.why.trim().slice(0, 300), who.userId, admin, this.now().toISOString())
      if (made.length === 0) {
        const [had] = await q<{ id: string; byAdmin: boolean }>(`SELECT "id","byAdmin" FROM "CoworkerHold" WHERE "organizationId" = $1 AND "scope" = $2 AND "target" = $3 AND "endedAt" IS NULL`, who.orgId, a.scope, target)
        // An admin's hold on top of the person's own: from now on the person alone cannot end it.
        if (had && admin && !had.byAdmin) await q(`UPDATE "CoworkerHold" SET "byAdmin" = true, "byUserId" = $3, "why" = $4 WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, had.id, who.userId, a.why.trim().slice(0, 300))
        return had ? { ok: true as const, id: had.id } : no('content-changed')
      }
      await appendRecord(q, { orgId: who.orgId, event: 'hold-set', jobId: a.scope === 'job' ? target : null, actorId: who.userId, summary: a.scope === 'person' ? 'everything of one person is kept' : a.scope === 'firm' ? 'everything of the firm is kept' : 'this job is kept' }, this.now())
      return { ok: true as const, id }
    })
  }

  /** What an admin keeps, only an admin lets go. */
  release(who: Person, id: string): Out {
    return this.cfg.db.tx(async (q) => {
      const admin = await isAdmin(q, who)
      await holdsFast(q, who.orgId, true)
      const [h] = await q<{ scope: HoldScope; target: string }>(`UPDATE "CoworkerHold" SET "endedAt" = $3::timestamptz, "endedBy" = $4 WHERE "organizationId" = $1 AND "id" = $2 AND "endedAt" IS NULL AND ($5::boolean OR ("byUserId" = $4 AND NOT "byAdmin")) RETURNING "scope","target"`, who.orgId, id, this.now().toISOString(), who.userId, admin)
      if (!h) return no('not-found')
      await appendRecord(q, { orgId: who.orgId, event: 'hold-ended', jobId: h.scope === 'job' ? h.target : null, actorId: who.userId, summary: h.scope === 'job' ? 'this job may go when its time is over' : 'it may go when its time is over' }, this.now())
      return { ok: true as const }
    })
  }
}
