/**
 * What models may cost (M07). A firm, a person and a job each have a limit; the first one reached counts. The most a call
 * could cost is set aside before it runs, so many calls at the same moment cannot pass a limit together. Months are counted
 * from the first, 5:30 in the morning Indian time.
 */
import type { Query } from './db'
import { JOB_FAMILY } from './job-family'

export type Scope = 'job' | 'user' | 'firm'
export interface Purse { scope: Scope; /** Whose: the root job, the person, or '*' for the firm. */ target: string; limit: bigint; used: bigint; /** Of a repeating job: the person said that one run may cost no more. */ own?: true }
export type Money = { ok: true; near: Purse[] } | { ok: false; scope: Scope | 'none'; purse: Purse | null }

const RUPEE = 1_000_000
const WARN_AT = { part: BigInt(8), of: BigInt(10) }
export const monthOf = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
export const nextMonth = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))

/** "₹1,20,000", "₹12.50", "less than ₹0.01" */
export function rupees(micros: bigint | number): string {
  const r = Number(micros) / RUPEE
  if (r > 0 && r < 0.01) return 'less than ₹0.01'
  return `₹${r.toLocaleString('en-IN', Number.isInteger(r) || r >= 1000 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

interface For { organizationId: string; userId: string; /** Null: before a job begins. Then the limit for each job counts, with nothing used. */ id: string | null }

/** Every limit that holds here, with what is used of it. A person's or job's own limit goes before the general one. */
export async function purses(q: Query, f: For, now: Date): Promise<Purse[]> {
  const limits = await q<{ scope: Scope; limitMicros: bigint }>(
    `${JOB_FAMILY} SELECT DISTINCT ON ("scope") "scope", "limitMicros" FROM "CoworkerBudget" WHERE "organizationId" = $1
       AND (("scope" = 'job' AND ("target" = '*' OR "target" IN (SELECT "id" FROM root))) OR ("scope" = 'user' AND "target" IN ($3,'*')) OR ("scope" = 'firm' AND "target" = '*'))
     ORDER BY "scope", ("target" <> '*') DESC`, f.organizationId, f.id ?? '', f.userId)
  if (limits.length === 0) return []
  const [spent] = await q<{ job: bigint; user: bigint; firm: bigint; root: string | null; most: bigint | null }>(
    `${JOB_FAMILY} SELECT COALESCE(SUM(x) FILTER (WHERE "jobId" IN (SELECT "id" FROM family)), 0)::bigint AS "job",
            COALESCE(SUM(x) FILTER (WHERE "userId" = $3 AND "createdAt" >= $4::timestamptz), 0)::bigint AS "user",
            COALESCE(SUM(x) FILTER (WHERE "createdAt" >= $4::timestamptz), 0)::bigint AS "firm", (SELECT "id" FROM root LIMIT 1) AS "root", (SELECT j."mostMicros" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" IN (SELECT "id" FROM root)) AS "most"
     FROM (SELECT "jobId","userId","createdAt", COALESCE("costMicros","reservedMicros") AS x FROM "CoworkerModelCall" WHERE "organizationId" = $1) s`,
    f.organizationId, f.id ?? '', f.userId, monthOf(now).toISOString())
  const target: Record<Scope, string> = { job: spent?.root ?? '', user: f.userId, firm: '*' }
  const all: Purse[] = limits.map((l) => ({ scope: l.scope, target: target[l.scope], limit: BigInt(l.limitMicros), used: BigInt(spent?.[l.scope] ?? 0) }))
  // It only makes the limit smaller, whatever an admin allows for a job.
  const most = spent?.most == null ? null : BigInt(spent.most)
  if (most === null || all.some((p) => p.scope === 'job' && p.limit <= most)) return all
  return [...all.filter((p) => p.scope !== 'job'), { scope: 'job', target: target.job, limit: most, used: BigInt(spent!.job), own: true }]
}

/** Is there anything left at all for a model that costs money? The door still looks at every single call. */
export async function canPay(q: Query, f: For, now: Date): Promise<boolean> {
  const all = await purses(q, f, now)
  return all.some((p) => p.scope === 'firm') && all.every((p) => p.used < p.limit)
}

/** Call inside the transaction that stores what is set aside. */
export async function checkMoney(q: Query, f: For, reserve: bigint, now: Date): Promise<Money> {
  if (reserve === BigInt(0)) return { ok: true, near: [] }
  // One at a time per firm, until this reservation is stored.
  await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7202))::text`, `coworker-money:${f.organizationId}`)
  const all = await purses(q, f, now)
  // No limit set means no paid model: spending is off until an admin decides.
  if (!all.some((p) => p.scope === 'firm')) return { ok: false, scope: 'none', purse: null }
  const over = all.find((p) => p.used + reserve > p.limit)
  if (over) return { ok: false, scope: over.scope, purse: over }
  return { ok: true, near: all.filter((p) => (p.used + reserve) * WARN_AT.of >= p.limit * WARN_AT.part) }
}
