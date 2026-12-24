/** What the models cost: for one job with its helpers, and for an admin by model, by person and by job. Real numbers from the calls. */
import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'
import { isAdmin } from './staff'

/** `rupees` leaves out the calls whose price nobody entered; `noPrice` counts them, so a sum is never quietly too small. */
export interface Used { calls: number; failed: number; tokensIn: number; tokensOut: number; rupees: number; noPrice: number }
export interface ModelUse extends Used { id: string; name: string; /** Runs on the firm's own machine. */ own: boolean }
export interface JobCost { all: Used; models: ModelUse[] }
export interface FirmCosts { from: Date; to: Date; all: Used; models: ModelUse[]; people: Array<Used & { userId: string; name: string; jobs: number; models: ModelUse[] }>; /** The ones that cost most. Whose they are, never what they were about. */ jobs: Array<Used & { id: string; name: string; at: Date }>; cut: boolean }

const RUPEE = 1_000_000
const MOST_PEOPLE = 500
const TOP_JOBS = 20
/** Every finished call with its price. A price of zero is a fact for a machine of our own; for a model outside it means that nobody entered one. */
const CALLS = `SELECT c."modelId", c."userId", c."jobId", c."status", c."createdAt", COALESCE(c."tokensIn", 0) AS "in", COALESCE(c."tokensOut", 0) AS "out", COALESCE(c."costMicros", c."reservedMicros") AS "micros", COALESCE(m."name", c."modelId") AS "model", COALESCE(m."isPrivate", false) AS "own",
    (m."id" IS NULL OR (NOT m."isPrivate" AND m."inMicros" = 0 AND m."outMicros" = 0)) AS "noPrice"
  FROM "CoworkerModelCall" c LEFT JOIN LATERAL (SELECT * FROM "CoworkerModel" x WHERE x."id" = c."modelId" AND x."organizationId" IN ($1, '*') ORDER BY x."organizationId" = '*' LIMIT 1) m ON true
  WHERE c."organizationId" = $1 AND c."status" <> 'running'`
const SUMS = `count(*)::int AS "calls", (count(*) FILTER (WHERE "status" = 'failed'))::int AS "failed", COALESCE(sum("in"), 0)::bigint AS "tokensIn", COALESCE(sum("out"), 0)::bigint AS "tokensOut", COALESCE(sum("micros") FILTER (WHERE NOT "noPrice"), 0)::bigint AS "micros", (count(*) FILTER (WHERE "noPrice" AND "status" = 'done'))::int AS "noPrice"`
interface SumDb { calls: number; failed: number; tokensIn: bigint; tokensOut: bigint; micros: bigint; noPrice: number }
const used = (r: SumDb | undefined): Used => ({ calls: r?.calls ?? 0, failed: r?.failed ?? 0, tokensIn: Number(r?.tokensIn ?? 0), tokensOut: Number(r?.tokensOut ?? 0), rupees: Number(r?.micros ?? 0) / RUPEE, noPrice: r?.noPrice ?? 0 })
type ModelDb = SumDb & { modelId: string; model: string; own: boolean }
const BY_MODEL = `"modelId", max("model") AS "model", bool_or("own") AS "own", ${SUMS}`
const model = (r: ModelDb): ModelUse => ({ id: r.modelId, name: r.model, own: r.own, ...used(r) })

/** The job, its helpers, and the readings of what it made. */
export const TEAM = `WITH RECURSIVE team AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN team t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)`
/** Call only for a job this person may see. */
export async function costOfJob(q: Query, orgId: string, jobId: string): Promise<JobCost> {
  const rows = await q<ModelDb>(`${TEAM}, looks AS (SELECT j."id" FROM "CoworkerJob" j JOIN "CoworkerLookOver" l ON l."organizationId" = $1 AND l."id" = j."checkId" AND l."jobId" = $2 WHERE j."organizationId" = $1)
    SELECT ${BY_MODEL} FROM (${CALLS}) c WHERE "jobId" IN (SELECT "id" FROM team UNION SELECT "id" FROM looks) GROUP BY "modelId" ORDER BY "calls" DESC, "modelId"`, orgId, jobId)
  const models = rows.map(model)
  const add = (k: keyof Used): number => models.reduce((n, m) => n + m[k], 0)
  return { models, all: { calls: add('calls'), failed: add('failed'), tokensIn: add('tokensIn'), tokensOut: add('tokensOut'), rupees: add('rupees'), noPrice: add('noPrice') } }
}

/** The same sum for each of several jobs at once. Call only for jobs this person may see. */
export async function costOfRuns(q: Query, orgId: string, jobIds: readonly string[]): Promise<Map<string, Used>> {
  if (jobIds.length === 0) return new Map()
  const rows = await q<SumDb & { root: string }>(
    `WITH RECURSIVE team AS (SELECT "id" AS "root", "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) UNION SELECT t."root", c."id" FROM "CoworkerJob" c JOIN team t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1),
       looks AS (SELECT l."jobId" AS "root", j."id" FROM "CoworkerJob" j JOIN "CoworkerLookOver" l ON l."organizationId" = $1 AND l."id" = j."checkId" AND l."jobId" = ANY($2::text[]) WHERE j."organizationId" = $1)
     SELECT f."root", ${SUMS} FROM (SELECT * FROM team UNION SELECT * FROM looks) f JOIN (${CALLS}) c ON c."jobId" = f."id" GROUP BY f."root"`, orgId, jobIds)
  return new Map(rows.map((r) => [r.root, used(r)]))
}

/** Null for anyone who is not an admin. */
export async function firmCosts(db: CoworkerDb, who: Person, span: { from: Date; to: Date }): Promise<FirmCosts | null> {
  return db.tx(async (q) => {
    if (!(await isAdmin(q, who))) return null
    const args = [who.orgId, span.from.toISOString(), span.to.toISOString()] as const
    const some = `(${CALLS} AND c."createdAt" >= $2::timestamptz AND c."createdAt" < $3::timestamptz) c`
    const [all] = await q<SumDb>(`SELECT ${SUMS} FROM ${some}`, ...args)
    const models = await q<ModelDb>(`SELECT ${BY_MODEL} FROM ${some} GROUP BY "modelId" ORDER BY "calls" DESC, "modelId"`, ...args)
    const nameOf = `(SELECT u."name" FROM "User" u WHERE u."id" = c."userId" AND u."organizationId" = $1)`
    const people = await q<SumDb & { userId: string; name: string | null; jobs: number }>(
      `SELECT c."userId", ${nameOf} AS "name", (SELECT count(*)::int FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."userId" = c."userId" AND j."parentJobId" IS NULL AND j."checkId" IS NULL AND j."createdAt" >= $2::timestamptz AND j."createdAt" < $3::timestamptz) AS "jobs", c.* FROM (SELECT "userId", ${SUMS} FROM ${some} GROUP BY "userId") c ORDER BY c."micros" DESC, c."calls" DESC, c."userId" LIMIT ${MOST_PEOPLE + 1}`, ...args)
    const each = await q<ModelDb & { userId: string }>(`SELECT "userId", ${BY_MODEL} FROM ${some} GROUP BY "userId", "modelId" ORDER BY "calls" DESC, "modelId"`, ...args)
    // A helper's calls count for the job the person started.
    const jobs = await q<SumDb & { id: string; name: string | null; createdAt: Date }>(
      `WITH RECURSIVE up AS (SELECT j."id" AS "of", j."id", j."parentJobId" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" IN (SELECT "jobId" FROM ${some}) UNION SELECT up."of", p."id", p."parentJobId" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1),
         s AS (SELECT up."id", c.* FROM ${some} JOIN up ON up."of" = c."jobId" AND up."parentJobId" IS NULL)
       SELECT j."id", j."createdAt", (SELECT u."name" FROM "User" u WHERE u."id" = j."userId" AND u."organizationId" = $1) AS "name", t.* FROM (SELECT "id" AS "root", ${SUMS} FROM s GROUP BY "id") t JOIN "CoworkerJob" j ON j."organizationId" = $1 AND j."id" = t."root" ORDER BY t."micros" DESC, t."tokensIn" DESC, j."id" LIMIT ${TOP_JOBS}`, ...args)
    return {
      ...span, all: used(all), models: models.map(model), cut: people.length > MOST_PEOPLE,
      people: people.slice(0, MOST_PEOPLE).map((p) => ({ userId: p.userId, name: p.name ?? 'Someone who left', jobs: p.jobs, ...used(p), models: each.filter((m) => m.userId === p.userId).map(model) })),
      jobs: jobs.map((j) => ({ id: j.id, name: j.name ?? 'Someone who left', at: j.createdAt, ...used(j) })),
    }
  })
}
