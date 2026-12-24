/** What this person's coworkers used, in real numbers from the database. An admin also sees the firm, by person. */
import { countMarks, type MarkCount } from './answer-marks'
import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'
import { isAdmin } from './staff'

/** `cost` in rupees. `unknown`: calls to a model whose price nobody has entered, so the sum leaves them out and says so. */
export interface Used { jobs: number; calls: number; wordsIn: number; wordsOut: number; cost: number; unknown: number }
/** `marks`: thumbs under answers this month. */
export interface UsageView { from: Date; mine: Used; marks: MarkCount; models: Array<{ name: string; inside: boolean; calls: number; cost: number | null }>; firm: { all: Used; people: Array<Used & { name: string }>; marks: MarkCount; limit: number | null } | null }

const RUPEE = 1_000_000
/** About three words to four tokens. Shown as "about". */
const words = (tokens: unknown): number => Math.round((Number(tokens ?? 0) * 3) / 4)
/** A price of zero is a fact for our own machine. For a model outside it means that nobody entered one. */
const CALLS = `SELECT c.*, COALESCE(m."isPrivate", false) AS "inside", m."name" AS "model", (m."id" IS NULL OR (NOT m."isPrivate" AND m."inMicros" = 0 AND m."outMicros" = 0)) AS "unpriced"
  FROM "CoworkerModelCall" c LEFT JOIN LATERAL (SELECT * FROM "CoworkerModel" x WHERE x."id" = c."modelId" AND x."organizationId" IN ($1, '*') ORDER BY x."organizationId" = '*' LIMIT 1) m ON true
  WHERE c."organizationId" = $1 AND c."createdAt" >= $2::timestamptz AND c."status" <> 'running'`
const SUMS = `count(*) AS "calls", COALESCE(sum("tokensIn"), 0) AS "tokensIn", COALESCE(sum("tokensOut"), 0) AS "tokensOut", COALESCE(sum(COALESCE("costMicros","reservedMicros")) FILTER (WHERE NOT "unpriced"), 0) AS "micros", count(*) FILTER (WHERE "unpriced") AS "unknown"`
interface SumDb { calls: bigint; tokensIn: bigint; tokensOut: bigint; micros: bigint | string; unknown: bigint; jobs?: bigint }
const used = (r: SumDb | undefined, jobs: unknown): Used => ({ jobs: Number(jobs ?? 0), calls: Number(r?.calls ?? 0), wordsIn: words(r?.tokensIn), wordsOut: words(r?.tokensOut), cost: Number(r?.micros ?? 0) / RUPEE, unknown: Number(r?.unknown ?? 0) })

/** The month as the money limits count it. */
export const monthStart = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))

export async function usageOf(db: CoworkerDb, who: Person, now = new Date()): Promise<UsageView> {
  const from = monthStart(now)
  const month = [who.orgId, from.toISOString()] as const
  return db.tx(async (q) => {
    const [sum] = await q<SumDb>(`SELECT ${SUMS} FROM (${CALLS}) c WHERE "userId" = $3`, ...month, who.userId)
    const [jobs] = await q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerJob" WHERE "organizationId" = $1 AND "createdAt" >= $2::timestamptz AND "userId" = $3 AND "parentJobId" IS NULL AND "checkId" IS NULL`, ...month, who.userId)
    const models = await q<SumDb & { model: string | null; modelId: string; inside: boolean }>(`SELECT "modelId", max("model") AS "model", bool_or("inside") AS "inside", ${SUMS} FROM (${CALLS}) c WHERE "userId" = $3 GROUP BY "modelId" ORDER BY count(*) DESC`, ...month, who.userId)
    return {
      from, mine: used(sum, jobs?.n), marks: await countMarks(q, who.orgId, who.userId, from),
      models: models.map((m) => ({ name: m.model ?? m.modelId, inside: m.inside, calls: Number(m.calls), cost: Number(m.unknown) > 0 ? null : Number(m.micros) / RUPEE })),
      firm: (await isAdmin(q, who)) ? await firmUse(q, who.orgId, month) : null,
    }
  })
}

async function firmUse(q: Query, orgId: string, month: readonly [string, string]): Promise<UsageView['firm']> {
  const people = await q<SumDb & { userId: string; name: string | null; jobs: bigint }>(
    `SELECT p."userId", (SELECT u."name" FROM "User" u WHERE u."id" = p."userId" AND u."organizationId" = $1) AS "name", COALESCE(j.n, 0) AS "jobs", COALESCE(s."calls", 0) AS "calls", COALESCE(s."tokensIn", 0) AS "tokensIn", COALESCE(s."tokensOut", 0) AS "tokensOut", COALESCE(s."micros", 0) AS "micros", COALESCE(s."unknown", 0) AS "unknown"
     FROM (SELECT "userId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "createdAt" >= $2::timestamptz UNION SELECT "userId" FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "createdAt" >= $2::timestamptz) p
     LEFT JOIN (SELECT "userId", count(*) AS n FROM "CoworkerJob" WHERE "organizationId" = $1 AND "createdAt" >= $2::timestamptz AND "parentJobId" IS NULL AND "checkId" IS NULL GROUP BY 1) j USING ("userId")
     LEFT JOIN (SELECT "userId", ${SUMS} FROM (${CALLS}) c GROUP BY 1) s USING ("userId") ORDER BY COALESCE(s."calls", 0) DESC, p."userId" LIMIT 500`, ...month)
  const [limit] = await q<{ limitMicros: bigint }>(`SELECT "limitMicros" FROM "CoworkerBudget" WHERE "organizationId" = $1 AND "scope" = 'firm' AND "target" = '*'`, orgId)
  const each = people.map((p) => ({ ...used(p, p.jobs), name: p.name ?? 'Someone who left' }))
  const add = (k: keyof Used): number => each.reduce((n, p) => n + p[k], 0)
  return { people: each, marks: await countMarks(q, orgId, null, new Date(month[1])), limit: limit ? Number(limit.limitMicros) / RUPEE : null, all: { jobs: add('jobs'), calls: add('calls'), wordsIn: add('wordsIn'), wordsOut: add('wordsOut'), cost: add('cost'), unknown: add('unknown') } }
}
