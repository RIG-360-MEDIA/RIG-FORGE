/** Gathers what is needed to say why nothing moves (see `stillOf`). Other firms are only ever a number in it. */
import type { Query } from './db'
import { doingNow, stillOf, type CardKind, type Still } from './desk-view'
import type { FileView } from './files'
import type { Person } from './passkeys'
import { projectsOf } from './start'
import type { HelperView, TeamStep } from './team-view'
import { isRecord, shortName } from './words'

export interface StillJob { id: string; coworkerId: string; status: string; statusReason: string | null; notBefore: Date | null; updatedAt: Date; modelId: string | null }

/** Jobs that will be taken before this one, in the order the worker takes them: firms in turn, then people, then age. */
async function before(q: Query, jobId: string, now: Date): Promise<number> {
  const [r] = await q<{ n: bigint }>(
    `WITH ready AS (SELECT "id","organizationId","userId","createdAt" FROM "CoworkerJob" WHERE "status" = 'queued' AND ("notBefore" IS NULL OR "notBefore" <= $2::timestamptz)),
       firm AS (SELECT "organizationId", max("lastRunAt") AS at FROM "CoworkerJob" WHERE "organizationId" IN (SELECT "organizationId" FROM ready) GROUP BY 1),
       person AS (SELECT "organizationId", "userId", max("lastRunAt") AS at FROM "CoworkerJob" WHERE ("organizationId","userId") IN (SELECT "organizationId","userId" FROM ready) GROUP BY 1, 2),
       line AS (SELECT r."id", row_number() OVER (ORDER BY f.at ASC NULLS FIRST, p.at ASC NULLS FIRST, r."createdAt", r."id") AS n FROM ready r JOIN firm f USING ("organizationId") JOIN person p USING ("organizationId","userId"))
     SELECT n FROM line WHERE "id" = $1`, jobId, now.toISOString())
  return Math.max(0, Number(r?.n ?? 1) - 1)
}

/** The model's work for this job right now, and how many others it has. A side question is no work on the job. */
async function thinking(q: Query, orgId: string, jobId: string): Promise<{ since: Date; others: number } | null> {
  const [c] = await q<{ since: Date; others: bigint }>(
    `SELECT c."createdAt" AS "since", (SELECT count(*) FROM "CoworkerModelCall" o WHERE o."status" = 'running' AND o."modelId" = c."modelId" AND o."id" <> c."id" AND o."createdAt" > c."createdAt" - interval '15 minutes') AS "others"
     FROM "CoworkerModelCall" c WHERE c."organizationId" = $1 AND c."jobId" = $2 AND c."status" = 'running' AND c."requestKey" NOT LIKE 'aside:%' ORDER BY c."createdAt" DESC LIMIT 1`, orgId, jobId)
  return c ? { since: c.since, others: Number(c.others) } : null
}

/** The name of the project a step looks into. Only one this person may see: a wrong id must not give a name away. */
async function projectName(q: Query, who: Person, args: unknown): Promise<string | null> {
  const p = isRecord(args) ? args.project : null
  if (isRecord(p)) return typeof p.name === 'string' ? p.name : null
  return typeof p === 'string' && p !== '' ? (await projectsOf(q, who, p))[0]?.name ?? null : null
}

export async function stillFor(q: Query, who: Person, job: StillJob, o: { steps: readonly TeamStep[]; helpers: readonly HelperView[]; mine: readonly CardKind[]; other: string | null; files: readonly FileView[]; now: Date }): Promise<Still | null> {
  const step = o.steps.findLast((s) => s.jobId === job.id && s.status === 'running')
  const fileName = (id: string): string | null => o.files.find((f) => f.id === id || shortName(f) === id)?.name ?? null
  return stillOf({
    job, mine: o.mine, other: o.other, now: o.now, helpers: [...new Set(o.helpers.filter((h) => h.open && h.parentId === job.id).map((h) => h.coworker))],
    running: step ? { text: doingNow(step, { project: await projectName(q, who, step.args), fileName }), since: step.at, coworkerId: step.coworkerId } : null,
    thinking: job.status === 'working' && !step ? await thinking(q, who.orgId, job.id) : null,
    before: job.status === 'queued' ? await before(q, job.id, o.now) : 0,
  })
}
