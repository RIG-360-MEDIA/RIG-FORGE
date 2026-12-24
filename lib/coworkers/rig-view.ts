/**
 * How coworkers are doing in every firm, for RIG (C2). Numbers, times and kinds of faults this program has a name for, and
 * nothing else: no title, no name of a person or a tool, no reason somebody typed. A test fills every text of every table
 * with one word and looks for it in here.
 */
import { SYSTEM, workerSilent, LIMITS } from './alerts'
import type { CoworkerDb, Query } from './db'
import { WHY_KNOWN } from './record-words'
import { openAccess, type RigAccessLine } from './rig-access'

export interface FirmLine {
  id: string; name: string; /** An admin or RIG stopped all coworkers there. */ off: boolean
  running: number; waiting: number; oldestMinutes: number | null; lastWork: Date | null
  /** Requests that wait for a yes for too long, and yeses that were given and are still not carried out. */
  stuckYes: number; stuckAfterYes: number; unsure: number
  faults: Array<{ kind: string; n: number }>
  rupees: number; /** Of the firm's own limit for this month. Null: no limit is set. */ percent: number | null
}
export interface WorkerLine { version: string; startedAt: Date; seenAt: Date; state: 'alive' | 'stopped' | 'silent' }
export interface RigViewData { at: Date; firms: FirmLine[]; workers: WorkerLine[]; silent: boolean; parts: Array<{ part: string; kind: string; n: number; lastAt: Date }>; alerts: number; problems: number; access: RigAccessLine[] }

const DAY = 86_400_000
/** Kinds of a model call that failed. An unknown one is only counted. */
const CALL_KINDS = ['too-long', 'stronger-too-long', 'stopped', 'interrupted', 'TimeoutError', 'AbortError', 'ModelFault']
const known = (reason: string | null, all: readonly string[]): string => { const r = (reason ?? '').split(':')[0]!; return all.includes(r) ? r : 'other' }

/** Only call for someone on RIG's list. `orgIds`: the firms that have coworkers turned on. */
export async function rigView(db: CoworkerDb, orgIds: readonly string[], nowMs = Date.now()): Promise<RigViewData> {
  const now = new Date(nowMs)
  return db.tx(async (q) => {
    const firms = await q<{ id: string }>(`SELECT DISTINCT "id" FROM (SELECT unnest($1::text[]) AS "id" UNION SELECT DISTINCT "organizationId" FROM "CoworkerJob") x ORDER BY 1`, [...orgIds])
    const names = await namesOf(q, firms.map((f) => f.id))
    const lines: FirmLine[] = []
    for (const f of firms) lines.push(await firmLine(q, f.id, names.get(f.id) ?? f.id, now))
    const workers = await q<{ version: string; startedAt: Date; seenAt: Date; stoppedAt: Date | null }>(`SELECT "version","startedAt","seenAt","stoppedAt" FROM "CoworkerWorker" ORDER BY "seenAt" DESC LIMIT 10`)
    const count = async (sql: string, ...p: unknown[]): Promise<number> => (await q<{ n: number }>(sql, ...p))[0]!.n
    return {
      at: now, firms: lines, silent: await workerSilent(q, now), access: await openAccess(q, now),
      workers: workers.map((w) => ({ version: w.version, startedAt: w.startedAt, seenAt: w.seenAt, state: w.stoppedAt ? 'stopped' : now.getTime() - w.seenAt.getTime() > LIMITS.silentMs ? 'silent' : 'alive' })),
      parts: await q(`SELECT "part","kind",sum("n")::int AS "n",max("lastAt") AS "lastAt" FROM "CoworkerFault" WHERE "hour" > $1::timestamptz GROUP BY 1, 2 ORDER BY "n" DESC, "part" LIMIT 50`, new Date(now.getTime() - DAY).toISOString()),
      alerts: await count(`SELECT count(*)::int AS n FROM "CoworkerAlert" WHERE "organizationId" = '${SYSTEM}' AND "overAt" IS NULL`), problems: await count(`SELECT count(*)::int AS n FROM "CoworkerProblem" WHERE "status" = 'new'`),
    }
  })
}

async function firmLine(q: Query, org: string, name: string, now: Date): Promise<FirmLine> {
  const at = now.toISOString()
  const [day, month] = [new Date(now.getTime() - DAY).toISOString(), new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()]
  const [j] = await q<{ running: number; waiting: number; oldest: Date | null; off: boolean }>(
    `SELECT (count(*) FILTER (WHERE "status" = 'working'))::int AS "running", (count(*) FILTER (WHERE "status" = 'queued'))::int AS "waiting", min("updatedAt") FILTER (WHERE "status" = 'queued') AS "oldest",
       EXISTS (SELECT 1 FROM "CoworkerSwitch" WHERE "organizationId" IN ($1, '*') AND "scope" = 'all') AS "off" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "status" IN ('working','queued')`, org)
  const [a] = await q<{ yes: number; after: number; unsure: number }>(
    `SELECT (count(*) FILTER (WHERE "status" = 'waiting' AND "createdAt" < $2::timestamptz AND ("expiresAt" IS NULL OR "expiresAt" > $5::timestamptz)))::int AS "yes", (count(*) FILTER (WHERE "status" = 'approved' AND "approvedAt" < $3::timestamptz))::int AS "after", (count(*) FILTER (WHERE "status" = 'unsure' AND "finishedAt" > $4::timestamptz))::int AS "unsure"
     FROM "CoworkerAction" WHERE "organizationId" = $1 AND "status" IN ('waiting','approved','unsure')`, org, new Date(now.getTime() - LIMITS.yesMs).toISOString(), new Date(now.getTime() - 10 * 60_000).toISOString(), day, at)
  const steps = await q<{ reason: string | null; n: number }>(`SELECT split_part("reason", ':', 1) AS "reason", count(*)::int AS n FROM "CoworkerAction" WHERE "organizationId" = $1 AND "status" = 'failed' AND "finishedAt" > $2::timestamptz GROUP BY 1`, org, day)
  const calls = await q<{ reason: string | null; n: number }>(`SELECT "reason", count(*)::int AS n FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "status" = 'failed' AND "createdAt" > $2::timestamptz GROUP BY 1`, org, day)
  const faults = new Map<string, number>()
  for (const s of steps) { const k = `step: ${known(s.reason, WHY_KNOWN)}`; faults.set(k, (faults.get(k) ?? 0) + s.n) }
  for (const c of calls) { const k = `model: ${known(c.reason, CALL_KINDS)}`; faults.set(k, (faults.get(k) ?? 0) + c.n) }
  const [m] = await q<{ used: bigint; limit: bigint | null; last: Date | null }>(
    `SELECT COALESCE(sum(COALESCE("costMicros","reservedMicros")) FILTER (WHERE "createdAt" >= $2::timestamptz), 0)::bigint AS "used", (SELECT "limitMicros" FROM "CoworkerBudget" WHERE "organizationId" = $1 AND "scope" = 'firm' AND "target" = '*') AS "limit", max("finishedAt") AS "last" FROM "CoworkerModelCall" WHERE "organizationId" = $1`, org, month)
  const limit = m!.limit === null ? null : Number(m!.limit)
  return {
    id: org, name, off: j!.off, running: j!.running, waiting: j!.waiting, oldestMinutes: j!.oldest ? Math.max(0, Math.floor((now.getTime() - j!.oldest.getTime()) / 60_000)) : null, lastWork: m!.last,
    stuckYes: a!.yes, stuckAfterYes: a!.after, unsure: a!.unsure, faults: [...faults].map(([kind, n]) => ({ kind, n })).sort((x, y) => y.n - x.n || x.kind.localeCompare(y.kind)), rupees: Number(m!.used) / 1_000_000, percent: limit === null ? null : limit === 0 ? 0 : Math.floor((Number(m!.used) * 100) / limit),
  }
}

/** RIG knows its customers by name. This is Forge's list of firms, not something a coworker or a person of the firm wrote. */
async function namesOf(q: Query, ids: readonly string[]): Promise<Map<string, string>> {
  const [t] = await q<{ t: string | null }>(`SELECT to_regclass('"Organization"')::text AS t`)
  const rows = t?.t ? await q<{ id: string; name: string }>(`SELECT "id","name" FROM "Organization" WHERE "id" = ANY($1::text[])`, [...ids]) : []
  return new Map(rows.map((r) => [r.id, r.name]))
}

/** RIG's own list, from this installation's settings: `firm:person`, with commas. */
export const onRigList = (list: readonly string[], who: { orgId: string; userId: string }): boolean => list.includes(`${who.orgId}:${who.userId}`)
