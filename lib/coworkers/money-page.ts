/**
 * The page of the money (M07): the admin sets the limits and answers who asks for more; a person sees their own. Everything
 * is in rupees here; inside, whole millionths of a rupee are counted.
 */
import { randomUUID } from 'node:crypto'

import { addMessage } from './chat'
import type { CoworkerDb, Query } from './db'
import { JOB_FAMILY, lockTree } from './job-family'
import { nextMonth, monthOf, purses, rupees, type Scope } from './money'
import { bellAdmins } from './notify'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { NEEDS_MONEY, wakeStanding } from './stand-still'
import { isAdmin } from './staff'
import { namesFor } from './mates'

const RUPEE = 1_000_000
const MOST = 10_000_000
const toRupees = (m: bigint | number | null | undefined): number => Math.round(Number(m ?? 0) / 10_000) / 100

export interface Purse { limit: number | null; used: number; near: boolean }
export interface MoneyAsk { id: string; name: string; coworker: string; jobId: string; scope: Scope; words: string; at: Date; limit: number; used: number }
export interface MyMoney { mine: Purse; eachJob: number | null; /** False: no limit for the firm, so no outside model is asked at all. */ open: boolean; renews: Date }
export interface FirmMoney { firm: Purse; eachPerson: number | null; eachJob: number | null; people: Array<{ id: string; name: string; used: number; limit: number | null; /** Its own limit, not the one for everybody. */ own: boolean }>; asks: MoneyAsk[]; renews: Date }
export type MoneyFailure = 'not-allowed' | 'not-found' | 'bad-amount' | 'too-little' | 'not-standing' | 'asked-already' | 'too-long'
export type MoneyDone = { ok: true } | { ok: false; why: MoneyFailure }

const near = (used: number, limit: number | null): boolean => limit !== null && used >= limit * 0.8
/** Null when it is no amount: whole paise, not below zero. */
const micros = (r: number): bigint | null => (Number.isFinite(r) && r >= 0 && r <= MOST && Math.abs(r * 100 - Math.round(r * 100)) < 1e-6 ? BigInt(Math.round(r * 100)) * BigInt(RUPEE / 100) : null)

export class MoneyPage {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  mine(who: Person): Promise<MyMoney> {
    return this.cfg.db.tx(async (q) => {
      const at = new Date(this.now())
      const all = await purses(q, { organizationId: who.orgId, userId: who.userId, id: null }, at)
      const my = all.find((p) => p.scope === 'user')
      const [used, limit] = [toRupees(my?.used ?? (await spent(q, who.orgId, at)).get(who.userId)), my ? toRupees(my.limit) : null]
      const job = all.find((p) => p.scope === 'job')
      return { mine: { limit, used, near: near(used, limit) }, eachJob: job ? toRupees(job.limit) : null, open: all.some((p) => p.scope === 'firm'), renews: nextMonth(at) }
    })
  }

  /** Null for anyone who is not an admin. Whose jobs, never what they are about. */
  firm(who: Person): Promise<FirmMoney | null> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return null
      const at = new Date(this.now())
      const limits = await q<{ scope: Scope; target: string; limitMicros: bigint }>(`SELECT "scope","target","limitMicros" FROM "CoworkerBudget" WHERE "organizationId" = $1`, who.orgId)
      const of = (scope: Scope, target = '*'): number | null => { const l = limits.find((x) => x.scope === scope && x.target === target); return l ? toRupees(l.limitMicros) : null }
      const by = await spent(q, who.orgId, at)
      const people = await q<{ id: string; name: string }>(`SELECT "id","name" FROM "User" WHERE "organizationId" = $1 AND "isActive" ORDER BY "name","id" LIMIT 500`, who.orgId)
      const used = toRupees([...by.values()].reduce((a, b) => a + b, BigInt(0)))
      return {
        firm: { limit: of('firm'), used, near: near(used, of('firm')) }, eachPerson: of('user'), eachJob: of('job'), renews: nextMonth(at), asks: await this.asks(q, who.orgId, at),
        people: people.map((p) => ({ id: p.id, name: p.name, used: toRupees(by.get(p.id)), limit: of('user', p.id) ?? of('user'), own: of('user', p.id) !== null })),
      }
    })
  }
  private async asks(q: Query, orgId: string, at: Date): Promise<MoneyAsk[]> {
    const nameOf = await namesFor(q, orgId)
    const rows = await q<{ id: string; jobId: string; userId: string; coworkerId: string; name: string | null; scope: Scope; words: string; at: Date }>(
      `SELECT a.*, j."coworkerId", (SELECT u."name" FROM "User" u WHERE u."id" = a."userId" AND u."organizationId" = $1) AS "name" FROM "CoworkerMoneyAsk" a JOIN "CoworkerJob" j ON j."organizationId" = $1 AND j."id" = a."jobId" WHERE a."organizationId" = $1 AND a."state" = 'asked' ORDER BY a."at", a."id" LIMIT 100`, orgId)
    return Promise.all(rows.map(async (r) => {
      const p = (await purses(q, { organizationId: orgId, userId: r.userId, id: r.jobId }, at)).find((x) => x.scope === r.scope)
      return { id: r.id, name: r.name ?? 'Someone who left', coworker: nameOf(r.coworkerId), jobId: r.jobId, scope: r.scope, words: r.words, at: r.at, limit: toRupees(p?.limit), used: toRupees(p?.used) }
    }))
  }

  /** `rupees` null takes the limit away. Without one for the firm no outside model is asked. */
  set(who: Person, a: { scope: Scope; person?: string | null; rupees: number | null }): Promise<MoneyDone> {
    return this.cfg.db.tx(async (q): Promise<MoneyDone> => {
      if (!(await isAdmin(q, who))) return { ok: false, why: 'not-allowed' }
      if (a.person && (a.scope !== 'user' || (await q(`SELECT 1 AS x FROM "User" WHERE "id" = $2 AND "organizationId" = $1`, who.orgId, a.person)).length === 0)) return { ok: false, why: 'not-found' }
      const m = a.rupees === null ? null : micros(a.rupees)
      if (a.rupees !== null && m === null) return { ok: false, why: 'bad-amount' }
      const at = new Date(this.now())
      // Jobs are locked before the money and the record, as everywhere.
      await wakeStanding(q, { orgId: who.orgId, reason: NEEDS_MONEY }, at)
      await this.write(q, who, a.scope, a.person || '*', m, at)
      return { ok: true }
    })
  }
  private async write(q: Query, who: Person, scope: Scope, target: string, m: bigint | null, at: Date): Promise<void> {
    // The same lock as the door takes: no call is let through on the old limit while the new one is written.
    await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7202))::text`, `coworker-money:${who.orgId}`)
    if (m === null) await q(`DELETE FROM "CoworkerBudget" WHERE "organizationId" = $1 AND "scope" = $2 AND "target" = $3`, who.orgId, scope, target)
    else await q(`INSERT INTO "CoworkerBudget" ("organizationId","scope","target","limitMicros","setBy","setAt") VALUES ($1,$2,$3,$4::bigint,$5,$6::timestamptz) ON CONFLICT ("organizationId","scope","target") DO UPDATE SET "limitMicros" = EXCLUDED."limitMicros", "setBy" = EXCLUDED."setBy", "setAt" = EXCLUDED."setAt"`, who.orgId, scope, target, m, who.userId, at.toISOString())
    await appendRecord(q, { orgId: who.orgId, event: 'money-limit-set', jobId: scope === 'job' && target !== '*' ? target : null, actorId: who.userId, summary: `${scope} ${target}: ${m === null ? 'none' : rupees(m)}` }, at)
  }

  /** The person of a job that stands still asks for more. */
  askMore(who: Person, jobId: string, words: string): Promise<MoneyDone> {
    return this.cfg.db.tx(async (q): Promise<MoneyDone> => {
      if (words.length > 500) return { ok: false, why: 'too-long' }
      const [root] = await q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL FOR UPDATE`, who.orgId, jobId, who.userId)
      if (!root) return { ok: false, why: 'not-found' }
      const [s] = await q<{ stands: { scope?: Scope | 'none' } | null }>(`${JOB_FAMILY} SELECT "stands" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" IN (SELECT "id" FROM family) AND "status" = 'waiting' AND "statusReason" = $3 LIMIT 1`, who.orgId, jobId, NEEDS_MONEY)
      if (!s) return { ok: false, why: 'not-standing' }
      const at = new Date(this.now())
      const scope = s.stands?.scope && s.stands.scope !== 'none' ? s.stands.scope : 'firm'
      const fresh = await q(`INSERT INTO "CoworkerMoneyAsk" ("id","organizationId","jobId","userId","scope","words","at") VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz) ON CONFLICT DO NOTHING RETURNING "id"`, randomUUID(), who.orgId, jobId, who.userId, scope, words.trim(), at.toISOString())
      if (fresh.length === 0) return { ok: false, why: 'asked-already' }
      const [u] = await q<{ name: string }>(`SELECT "name" FROM "User" WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, who.userId)
      await bellAdmins(q, who.orgId, `${u?.name ?? 'Someone'} asks for more money for a job`, words.trim() || 'A job stands still because a limit is reached.', at)
      await addMessage(q, who.orgId, jobId, 'note', 'You asked your admin for more money for this job.', null, at)
      await appendRecord(q, { orgId: who.orgId, event: 'money-asked', jobId, actorId: who.userId, summary: scope }, at)
      return { ok: true }
    })
  }

  /** `rupees`: the new limit as a whole, not what comes on top. Null: no. Of two admins only the first one counts. */
  answer(who: Person, askId: string, amount: number | null): Promise<MoneyDone> {
    return this.cfg.db.tx(async (q): Promise<MoneyDone> => {
      if (!(await isAdmin(q, who))) return { ok: false, why: 'not-allowed' }
      const [of] = await q<{ jobId: string }>(`SELECT "jobId" FROM "CoworkerMoneyAsk" WHERE "id" = $1 AND "organizationId" = $2`, askId, who.orgId)
      if (of) await lockTree(q, who.orgId, of.jobId)
      const [a] = await q<{ jobId: string; userId: string; scope: Scope }>(`SELECT * FROM "CoworkerMoneyAsk" WHERE "id" = $1 AND "organizationId" = $2 AND "state" = 'asked' FOR UPDATE`, askId, who.orgId)
      if (!a) return { ok: false, why: 'not-found' }
      const at = new Date(this.now())
      const m = amount === null ? null : micros(amount)
      if (amount !== null && m === null) return { ok: false, why: 'bad-amount' }
      if (m !== null) {
        const p = (await purses(q, { organizationId: who.orgId, userId: a.userId, id: a.jobId }, at)).find((x) => x.scope === a.scope)
        if (p && m <= (p.used > p.limit ? p.used : p.limit)) return { ok: false, why: 'too-little' }
      }
      await q(`UPDATE "CoworkerMoneyAsk" SET "state" = $2, "answeredBy" = $3, "answeredAt" = $4::timestamptz WHERE "id" = $1`, askId, m === null ? 'refused' : 'raised', who.userId, at.toISOString())
      await addMessage(q, who.orgId, a.jobId, 'note', m === null ? 'Your admin said no to more money for this job. You can go on with a model of our own.' : 'Your admin allowed more money. The job goes on.', null, at)
      if (m === null) return { ok: true }
      await wakeStanding(q, { orgId: who.orgId, reason: NEEDS_MONEY }, at)
      await this.write(q, who, a.scope, a.scope === 'job' ? a.jobId : a.scope === 'user' ? a.userId : '*', m, at)
      return { ok: true }
    })
  }
}

/** What each person used this month. Work that is under way counts with what was set aside for it. */
async function spent(q: Query, orgId: string, now: Date): Promise<Map<string, bigint>> {
  const rows = await q<{ userId: string; n: bigint }>(`SELECT "userId", COALESCE(SUM(COALESCE("costMicros","reservedMicros")), 0)::bigint AS n FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "createdAt" >= $2::timestamptz GROUP BY 1`, orgId, monthOf(now).toISOString())
  return new Map(rows.map((r) => [r.userId, BigInt(r.n)]))
}
