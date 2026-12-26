/**
 * Which of a person's computers a job works on, what the helper there can do, and how far long work there is. Many have a
 * PC in the office and a laptop on site: a job stays on one of them, and when more than one is on, the person says which.
 */
import { z } from 'zod'

import type { Query } from './db'
import { rootJob } from './files'
import { JOB_FAMILY } from './job-family'
import { noHidden } from './letters'
import { NotDoneError } from './tools'

export type ComputerKind = 'chrome' | 'windows'
export type ScreenState = 'open' | 'locked' | 'permission' | 'paused'
type Owner = { orgId: string; userId: string }

const ONLINE_MS = 60_000
const MAX_NAME = 60
/** Long work that was not heard of for this long is taken as lost. */
export const LOST_MS = 10 * 60_000
/** What an older helper cannot do. Anything else works with every one. */
const NEEDS: Readonly<Record<string, number>> = { 'pc.replace': 2, 'pc.kept': 2, 'pc.now': 2, 'pc.back': 2, 'apps.picture': 2, 'apps.near': 2, 'apps.pressat': 2, 'pc.inside': 3, 'apps.find': 6 }
/** A helper before this one should be updated. */
export const NEWEST_HELPER = 6
/** From this one on it takes the firm's own list of programs. */
export const TAKES_PROGRAMS = 4
const SHUT: Readonly<Record<Exclude<ScreenState, 'open'>, string>> = { locked: 'pc-is-locked', permission: 'windows-asks-something', paused: 'paused-by-person' }
/** Tools that work on a computer. Their open cards belong to the one the person saw. */
const ON_A_COMPUTER = ['pc', 'apps', 'undo', 'forms', 'page']

/** What the helper says when it connects. The older ones say nothing. */
export const helloSchema = z.strictObject({ version: z.number().int().min(1).max(1000).optional(), programs: z.array(z.string().max(60)).max(50).optional(), folders: z.array(z.string().max(120)).max(20).optional() })
export const screenState = z.enum(['open', 'locked', 'permission', 'paused'])

interface Row { id: string; name: string; session: string | null; seenAt: Date | null; version: number; state: ScreenState; about: { programs?: string[]; folders?: string[] } | null }
export const isOnline = (c: { session: string | null; seenAt: Date | null }, now: number): boolean => c.session !== null && c.seenAt !== null && now - c.seenAt.getTime() < ONLINE_MS
const quoted = (rows: readonly Row[]): string => rows.map((r) => `"${r.name}"`).join(', ')

const mine = (q: Query, who: Owner, kind: ComputerKind): Promise<Row[]> => q<Row>(
  `SELECT "id","name","session","seenAt","version","state","about" FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = $3 AND "removedAt" IS NULL ORDER BY lower("name"), "id"`, who.orgId, who.userId, kind)
const pinned = async (q: Query, orgId: string, root: string, kind: ComputerKind): Promise<string | null> =>
  (await q<{ id: string }>(`SELECT "computerId" AS id FROM "CoworkerJobComputer" WHERE "organizationId" = $1 AND "jobId" = $2 AND "kind" = $3`, orgId, root, kind))[0]?.id ?? null

/**
 * The computer for this command. It must be this job's own person's: never a colleague's. A job keeps the one it began with,
 * so a file fetched from the office PC is never saved to the laptop by chance.
 */
export async function computerFor(q: Query, who: Owner & { jobId: string; /** Only this one: a watched folder stands on one computer. */ computerId?: string }, kind: ComputerKind, what: string, now: number): Promise<{ id: string }> {
  const all = await mine(q, who, kind)
  const on = all.filter((c) => isOnline(c, now))
  if (who.computerId !== undefined) {
    const own = on.find((c) => c.id === who.computerId)
    if (!own) throw new NotDoneError('computer-not-connected')
    return ready(own, kind, what)
  }
  const root = await rootJob(q, who.orgId, who.jobId)
  const kept = root ? await pinned(q, who.orgId, root, kind) : null
  let c = all.find((x) => x.id === kept)
  if (c && !on.includes(c)) throw new NotDoneError(on.length > 0 ? `computer-not-connected: this job works on "${c.name}", which is off. On now: ${quoted(on)}` : 'computer-not-connected')
  if (!c) {
    if (on.length === 0) throw new NotDoneError('computer-not-connected')
    if (on.length > 1) throw new NotDoneError(`which-computer: ${quoted(on)}`)
    c = on[0]!
    if (root) {
      await q(`INSERT INTO "CoworkerJobComputer" ("organizationId","jobId","kind","computerId","createdAt") VALUES ($1,$2,$3,$4,$5::timestamptz)
               ON CONFLICT ("organizationId","jobId","kind") DO UPDATE SET "computerId" = excluded."computerId" WHERE "CoworkerJobComputer"."computerId" = $6`, who.orgId, root, kind, c.id, new Date(now).toISOString(), kept)
      // Two steps at the same moment: the first one's choice counts for both.
      const first = await pinned(q, who.orgId, root, kind)
      c = on.find((x) => x.id === first) ?? c
    }
  }
  return ready(c, kind, what)
}
function ready(c: { id: string; name: string; state: ScreenState; version: number }, kind: ComputerKind, what: string): { id: string } {
  if (kind === 'windows' && c.state !== 'open') throw new NotDoneError(SHUT[c.state])
  if ((NEEDS[what] ?? 1) > c.version) throw new NotDoneError(`helper-too-old: on "${c.name}"`)
  return { id: c.id }
}

/** `here`: the one this job works on. `old`: the helper there has to be updated. */
export interface Choice { name: string; kind: ComputerKind; on: boolean; here: boolean; state: ScreenState; old: boolean; programs: string[]; folders: string[] }
export async function choices(q: Query, who: Owner & { jobId: string }, now: number): Promise<Choice[]> {
  const root = await rootJob(q, who.orgId, who.jobId)
  const out: Choice[] = []
  for (const kind of ['windows', 'chrome'] as const) {
    const kept = root ? await pinned(q, who.orgId, root, kind) : null
    out.push(...(await mine(q, who, kind)).map((c) => ({ name: c.name, kind, on: isOnline(c, now), here: c.id === kept, state: c.state, old: kind === 'windows' && c.version < NEWEST_HELPER, programs: c.about?.programs ?? [], folders: c.about?.folders ?? [] })))
  }
  return out
}

export type NotChosen = 'no-such-computer' | 'a-yes-is-still-open' | 'no-such-job'
export async function chooseComputer(q: Query, who: Owner & { jobId: string }, want: { name: string } | { id: string }, now: Date): Promise<{ ok: true; name: string; kind: ComputerKind } | { ok: false; why: NotChosen }> {
  const root = await rootJob(q, who.orgId, who.jobId)
  const [job] = root ? await q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 FOR UPDATE`, who.orgId, root, who.userId) : []
  if (!job) return { ok: false, why: 'no-such-job' }
  const all = await q<{ id: string; name: string; kind: ComputerKind }>(`SELECT "id","name","kind" FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL`, who.orgId, who.userId)
  const fit = all.filter((c) => ('id' in want ? c.id === want.id : c.name.toLowerCase() === want.name.trim().toLowerCase()))
  if (fit.length !== 1) return { ok: false, why: 'no-such-computer' }
  // A card says "save in C:\Work": the person meant the computer the job was on when they read it.
  const open = await q(`${JOB_FAMILY} SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM family) AND "status" IN ('waiting','approved','running') AND "tool" = ANY($3::text[]) LIMIT 1`, who.orgId, job.id, ON_A_COMPUTER)
  if (open.length > 0) return { ok: false, why: 'a-yes-is-still-open' }
  await q(`INSERT INTO "CoworkerJobComputer" ("organizationId","jobId","kind","computerId","createdAt") VALUES ($1,$2,$3,$4,$5::timestamptz)
           ON CONFLICT ("organizationId","jobId","kind") DO UPDATE SET "computerId" = excluded."computerId", "createdAt" = excluded."createdAt"`, who.orgId, job.id, fit[0]!.kind, fit[0]!.id, now.toISOString())
  return { ok: true, name: fit[0]!.name, kind: fit[0]!.kind }
}

export const tidyName = (s: string): string => noHidden(s).replace(/\p{Cc}/gu, '').replace(/"/g, "'").trim().slice(0, MAX_NAME)
/** Two computers of one person never carry the same name: they and the coworker tell them apart by it. */
export async function freeName(q: Query, who: Owner, want: string, except = ''): Promise<string> {
  const base = tidyName(want) || 'My computer'
  const taken = new Set((await q<{ name: string }>(`SELECT "name" FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL AND "id" <> $3`, who.orgId, who.userId, except)).map((r) => r.name.toLowerCase()))
  for (let n = 1; ; n++) { const name = n === 1 ? base : `${base.slice(0, MAX_NAME - 5)} ${n}`; if (!taken.has(name.toLowerCase())) return name }
}
export async function renameComputer(q: Query, who: Owner, id: string, want: string): Promise<string | null> {
  if (tidyName(want) === '') return null
  const name = await freeName(q, who, want, id)
  return (await q<{ name: string }>(`UPDATE "CoworkerComputer" SET "name" = $4 WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "removedAt" IS NULL RETURNING "name"`, id, who.orgId, who.userId, name))[0]?.name ?? null
}

/** How long work on the PC for one step stands. Null when it was not long, or is not known. */
export interface Fate { status: 'going' | 'done' | 'failed' | 'unsure'; result: unknown; lost: boolean }
export async function fateOf(q: Query, orgId: string, actionId: string, now: number): Promise<Fate | null> {
  const [c] = await q<{ status: Fate['status']; result: unknown; heardAt: Date | null }>(`SELECT "status","result","heardAt" FROM "CoworkerCommand" WHERE "organizationId" = $1 AND "actionId" = $2 AND "goingAt" IS NOT NULL ORDER BY "createdAt" DESC LIMIT 1`, orgId, actionId)
  return c ? { status: c.status, result: c.result, lost: c.status === 'going' && now - (c.heardAt?.getTime() ?? 0) > LOST_MS } : null
}
/** For the page: "42 of 100". Only the person's own job. */
export async function howFar(q: Query, who: Owner, jobId: string): Promise<Array<{ actionId: string; done: number; of: number }>> {
  const rows = await q<{ actionId: string; result: { done?: unknown; of?: unknown } | null }>(`SELECT "actionId","result" FROM "CoworkerCommand" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" = $3 AND "goingAt" IS NOT NULL AND "status" = 'going' ORDER BY "createdAt"`, who.orgId, who.userId, jobId)
  return rows.map((r) => ({ actionId: r.actionId, done: Number(r.result?.done) || 0, of: Number(r.result?.of) || 0 }))
}
/** Both for the page, or null when the job is not theirs. */
/** For a card: on which of several computers it happens. Null when there is only one, or it is no work on a computer. */
export async function computerOnCard(q: Query, orgId: string, a: { tool: string; rootId: string; jobUserId: string }): Promise<string | null> {
  if (!ON_A_COMPUTER.includes(a.tool)) return null
  const [c] = await q<{ name: string; many: boolean }>(
    `SELECT c."name", (SELECT count(*) FROM "CoworkerComputer" o WHERE o."organizationId" = $1 AND o."userId" = $3 AND o."kind" = c."kind" AND o."removedAt" IS NULL) > 1 AS "many"
     FROM "CoworkerJobComputer" p JOIN "CoworkerComputer" c ON c."organizationId" = $1 AND c."id" = p."computerId" AND c."userId" = $3 WHERE p."organizationId" = $1 AND p."jobId" = $2 AND p."kind" = $4`,
    orgId, a.rootId, a.jobUserId, ['forms', 'page'].includes(a.tool) ? 'chrome' : 'windows')
  return c?.many ? c.name : null
}

export async function jobComputers(q: Query, who: Owner, jobId: string, now: number): Promise<{ computers: Choice[]; work: Array<{ actionId: string; done: number; of: number }> } | null> {
  const [job] = await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3`, who.orgId, jobId, who.userId)
  return job ? { computers: await choices(q, { ...who, jobId }, now), work: await howFar(q, who, jobId) } : null
}
