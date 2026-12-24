// Before a release: would a finished job now be told something else than it was? Each of the last jobs is run again from
// its stored answers with the program as it is now. No model is asked, no tool runs, and nothing is kept: all of it
// happens in one transaction that is always rolled back.
// Run: node --import tsx tests/coworkers-lab/exam/replay.ts   (reads COWORKERS_REPLAY_DATABASE_URL, a copy on this computer)
import { pathToFileURL } from 'node:url'

import { PrismaClient } from '@prisma/client'

import { assemble, type Crew } from '../../../lib/coworkers/assemble'
import type { CoworkerDb, Query } from '../../../lib/coworkers/db'
import type { EngineResult } from '../../../lib/coworkers/engine'
import { commandKey, examKeys, officeParts } from './one'

export interface Replayed {
  job: string
  coworker: string
  helper: boolean
  /** The program that began the job. */
  version: string | null
  steps: number
  /** Steps it would now be asked in other words, in order. */
  changed: string[]
  /** It would ask the model or start a tool where it did not before, or it would end otherwise. */
  odd: string | null
}
export interface ReplayReport { jobs: number; same: number; changed: Replayed[]; odd: Replayed[] }
/** Lets a test change what the model is told, as a new release would. */
export type Change = (crew: Crew) => void

class RolledBack extends Error {}
const away = (): never => { throw new Error('not in a replay') }

/** Everything goes through one transaction, one piece at a time. A piece that fails is undone alone, as it would be outside. */
function inside(q: Query): CoworkerDb {
  let last: Promise<unknown> = Promise.resolve()
  let n = 0
  return {
    tx: (fn) => {
      const run = last.then(async () => {
        const name = `piece_${n++}`
        await q(`SAVEPOINT ${name}`)
        try { const r = await fn(q); await q(`RELEASE SAVEPOINT ${name}`); return r } catch (e) { await q(`ROLLBACK TO SAVEPOINT ${name}`); throw e }
      })
      last = run.catch(() => undefined)
      return run
    },
  }
}

/** The last finished jobs and all their helpers, newest first. */
async function lastJobs(q: Query, most: number): Promise<Array<Record<string, unknown> & { id: string; organizationId: string; coworkerId: string; parentJobId: string | null; status: string; engineVersion: string | null; answer: string | null }>> {
  return q(`WITH RECURSIVE root AS (SELECT * FROM "CoworkerJob" WHERE "parentJobId" IS NULL AND "status" = 'done' ORDER BY "updatedAt" DESC, "id" LIMIT $1::int),
    team AS (SELECT * FROM root UNION SELECT c.* FROM "CoworkerJob" c JOIN team t ON c."organizationId" = t."organizationId" AND c."parentJobId" = t."id")
    SELECT * FROM team WHERE "status" = 'done' ORDER BY "updatedAt" DESC, "id"`, most)
}

/** Nobody answers there. Only the setting counts: with full emails allowed there are more tools, and the model is told of them. */
const closedGoogle = (whole: boolean): object => new Proxy({}, { get: (_t, part) => (part === 'mail' ? new Proxy({}, { get: (_m, what) => (what === 'whole' ? whole : away) }) : away) })

async function replayOne(q: Query, job: Awaited<ReturnType<typeof lastJobs>>[number], change?: Change): Promise<Replayed> {
  const changed = new Set<string>()
  const odd: string[] = []
  const crew = assemble({
    db: inside(q), orgIds: [job.organizationId], keys: examKeys, commandKey, forgeHosts: ['forge.office.example'], atOnce: 1, modelPlaces: 1, office: officeParts,
    call: async () => { odd.push('asks the model a step it was never asked'); throw new Error('no model in a replay') },
    search: away, fetcher: away, forge: new Proxy({}, { get: () => away }) as never, google: closedGoogle(process.env.COWORKERS_FULL_MAIL === 'on') as never, onError: () => {},
  })
  for (const t of crew.registry.list()) for (const [name, a] of Object.entries(t.actions)) Object.assign(a, { run: async () => { odd.push(`starts ${t.id}.${name}, which it did not do before`); throw new Error('no tool runs in a replay') } })
  change?.(crew)
  const cfg = Reflect.get(crew.workers[0]!, 'cfg') as { door: object; runner: { engine: (job: unknown, signal: AbortSignal, run: { stands: null }) => Promise<EngineResult> } }
  Object.assign(Reflect.get(cfg.door, 'cfg') as object, { onDrift: (_job: string, step: string) => { changed.add(step) } })
  const [{ n } = { n: 0 }] = await q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'done'`, job.organizationId, job.id)
  // A job keeps the instructions and tools of its start. Here the ones of today are wanted, or no change would ever be seen.
  await q(`DELETE FROM "CoworkerJobSetup" WHERE "organizationId" = $1 AND "jobId" = $2`, job.organizationId, job.id)
  // It works again, inside this transaction only.
  await q(`UPDATE "CoworkerJob" SET "status" = 'working', "answer" = NULL, "deadlineAt" = now() + interval '1 day' WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id)
  const end = await cfg.runner.engine({ ...job, status: 'working' }, new AbortController().signal, { stands: null }).catch((e: unknown): EngineResult | string => `broke: ${e instanceof Error ? e.message.slice(0, 160) : 'unknown'}`)
  if (typeof end === 'string') odd.push(end)
  else if (end.state !== 'done') odd.push(`ends as "${end.state}", it was done before`)
  else if (end.answer !== job.answer) odd.push('ends with another answer')
  return { job: job.id, coworker: job.coworkerId, helper: job.parentJobId !== null, version: job.engineVersion, steps: n, changed: [...changed], odd: odd[0] ?? null }
}

export async function replay(prisma: PrismaClient, o: { most?: number; change?: Change } = {}): Promise<ReplayReport> {
  const all: Replayed[] = []
  const plain: Query = (sql, ...p) => prisma.$queryRawUnsafe(sql, ...p)
  for (const job of await lastJobs(plain, o.most ?? 50)) {
    await prisma.$transaction(async (t) => {
      all.push(await replayOne((sql, ...p) => t.$queryRawUnsafe(sql, ...p), job, o.change))
      throw new RolledBack()
    }, { maxWait: 10_000, timeout: 120_000 }).catch((e: unknown) => { if (!(e instanceof RolledBack)) throw e })
  }
  return { jobs: all.length, same: all.filter((x) => x.changed.length === 0 && !x.odd).length, changed: all.filter((x) => x.changed.length > 0), odd: all.filter((x) => x.odd !== null) }
}

/** No words of any job, only its number: the report may be read by people who may not read the job. */
export function replayText(r: ReplayReport): string {
  const line = (x: Replayed): string => `  job ${x.job} (${x.coworker}${x.helper ? ', helper' : ''}, program ${x.version ?? 'unknown'}): ${[...(x.changed.length > 0 ? [`${x.changed.length} of ${x.steps} steps, first at ${x.changed[0]}`] : []), ...(x.odd ? [x.odd] : [])].join('; ')}`
  const all = [...new Map([...r.changed, ...r.odd].map((x) => [x.job, x])).values()]
  return [`Replay of ${r.jobs} finished jobs, helpers counted too: ${r.same} are told the same as before, ${r.changed.length} would now be told something different, ${r.odd.length} would end otherwise.`, ...all.map(line)].join('\n')
}

async function main(): Promise<void> {
  const url = process.env.COWORKERS_REPLAY_DATABASE_URL ?? ''
  if (!/@(localhost|127\.0\.0\.1):\d+\//.test(url)) throw new Error('COWORKERS_REPLAY_DATABASE_URL must be a copy of the database on this computer')
  const prisma = new PrismaClient({ datasourceUrl: url })
  try { process.stdout.write(`${replayText(await replay(prisma))}\n`) } finally { await prisma.$disconnect() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main()
