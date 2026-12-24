/**
 * What the runs of one repeating job have in common. The same fault rings once, and again when it is over (HE27). A part
 * that could not be read stays named in every result until a run has read it (OC16). Counted by the program.
 */
import { typedAddresses } from './coverage'
import type { Query } from './db'
import { JOB_FAMILY } from './job-family'
import { bell } from './notify'
import { wasSeen, type PageKind } from './page-kind'
import { whyNot, sinceDay } from './why-not'

type Job = Parameters<typeof bell>[1]
/** A run that failed before it had done anything is tried again after so many minutes. */
const AGAIN_MIN = [5, 15, 30]
const [MOST_PARTS, MOST_KNOWN, FORGET_MS] = [30, 100, 60 * 86_400_000]

/** Called when a job ended or waits for the person. For a repeating job it decides whether the person has to hear it. */
export async function turnEnded(q: Query, job: Job, what: Parameters<typeof bell>[2], now: Date): Promise<void> {
  // A job that stands still has not ended: it says nothing about whether the repeating job works.
  if (!job.scheduleId || what === 'needs-a-yes' || what === 'stands-still') return bell(q, job, what, now)
  const [s] = await q<{ kind: string; status: string; rule: { every?: string } | null; runFault: string | null; retries: number; why: string | null }>(
    `SELECT "kind","status","statusReason" AS "why","rule","runFault","retries" FROM "CoworkerSchedule" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 FOR UPDATE`, job.scheduleId, job.organizationId, job.userId)
  if (!s) return bell(q, job, what, now)
  const did = await deeds(q, job)
  const fault = what === 'failed' ? await reasonOf(q, job) : did.tried > 0 && did.worked === 0 && !did.personSaidNo ? 'nothing-worked' : null
  if (fault === null) {
    await q(`UPDATE "CoworkerSchedule" SET "runFault" = NULL, "badRuns" = 0, "retries" = 0 WHERE "id" = $1`, job.scheduleId)
    return bell(q, job, 'done', now, s.runFault ? 'It works again. ' : '')
  }
  // A person who paused it, or whose job runs once and is over, is not surprised by a new start. "Once" may still be tried again.
  // The same for the last of "only five times", and for the run on its last day.
  const open = s.status === 'on' || (s.status === 'ended' && (s.rule?.every === 'once' || s.why === 'done-so-often' || s.why === 'its-last-day'))
  if (what === 'failed' && !did.began && s.kind === 'job' && open && s.retries < AGAIN_MIN.length) {
    const at = new Date(now.getTime() + AGAIN_MIN[s.retries]! * 60_000).toISOString()
    await q(`UPDATE "CoworkerSchedule" SET "retries" = "retries" + 1, "status" = 'on', "statusReason" = 'trying-again', "nextAt" = LEAST("nextAt", $2::timestamptz), "dueAt" = NULL, "timesLeft" = "timesLeft" + 1 WHERE "id" = $1`, job.scheduleId, at)
    await q(`UPDATE "CoworkerJob" SET "outcome" = 'tried-again' WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id)
    return
  }
  await q(`UPDATE "CoworkerSchedule" SET "runFault" = $2, "badRuns" = "badRuns" + 1, "retries" = 0 WHERE "id" = $1`, job.scheduleId, fault)
  if (s.runFault !== fault) await bell(q, job, 'failed', now)
}

/** Numbers change from run to run ("after 3 tries"); the fault stays the same. */
async function reasonOf(q: Query, job: Job): Promise<string> {
  const [j] = await q<{ why: string | null }>(`SELECT "statusReason" AS why FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id)
  return (j?.why ?? 'failed').replace(/\d+/g, '#').slice(0, 300)
}

async function deeds(q: Query, job: Job): Promise<{ tried: number; worked: number; began: boolean; personSaidNo: boolean }> {
  const rows = await q<{ status: string; n: number; began: number }>(
    `${JOB_FAMILY} SELECT "status", count(*)::int AS n, count("startedAt")::int AS began FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM family) AND "tool" NOT IN ('plan','review') GROUP BY "status"`, job.organizationId, job.id)
  const n = (...s: string[]): number => rows.filter((r) => s.includes(r.status)).reduce((a, r) => a + r.n, 0)
  return { tried: rows.reduce((a, r) => a + r.n, 0), worked: n('done', 'unsure', 'running', 'approved', 'waiting'), began: rows.some((r) => r.began > 0), personSaidNo: n('rejected', 'cancelled') > 0 }
}

interface Part { address: string; since: string; why: string }
export interface Parts { open: Part[]; known: string[] }
const partsOf = (v: unknown): Parts => { const p = (v ?? {}) as Partial<Parts>; return { open: Array.isArray(p.open) ? p.open : [], known: Array.isArray(p.known) ? p.known : [] } }

/** What this run read and could not read, put together with what was still open before. Pure, so it can be tested fully. */
export function partsAfter(old: Parts, ran: { read: readonly string[]; failed: ReadonlyArray<{ address: string; why: string }>; typed: readonly string[] }, now: Date): Parts {
  const read = new Set(ran.read)
  // An address a model made up is no part of the job: only what the person named, or an earlier run has read.
  const counts = new Set([...ran.typed, ...old.known])
  const before = new Map(old.open.filter((p) => !read.has(p.address) && now.getTime() - Date.parse(p.since) < FORGET_MS).map((p) => [p.address, p]))
  for (const f of ran.failed) if (counts.has(f.address) && !read.has(f.address)) before.set(f.address, { address: f.address, since: before.get(f.address)?.since ?? now.toISOString(), why: f.why })
  return { open: [...before.values()].slice(-MOST_PARTS), known: [...new Set([...old.known, ...ran.read])].slice(-MOST_KNOWN) }
}

/** The lines under the answer of a repeating job. */
export function partsLine(open: readonly Part[]): string {
  if (open.length === 0) return ''
  return `Still open, not read:\n${open.map((p) => `- ${p.address}: not since ${sinceDay(new Date(p.since))}, because ${whyNot(p.why)}`).join('\n')}\nSo nothing can be said about ${open.length === 1 ? 'this page' : 'these pages'}.`
}

/** Called once when the run ends, in the same step that stores its answer. */
export async function withOpenParts(q: Query, job: { id: string; organizationId: string; scheduleId: string | null; goal: string }, answer: string, now: Date): Promise<string> {
  if (!job.scheduleId) return answer
  const [s] = await q<{ openParts: unknown }>(`SELECT "openParts" FROM "CoworkerSchedule" WHERE "id" = $1 AND "organizationId" = $2 FOR UPDATE`, job.scheduleId, job.organizationId)
  if (!s) return answer
  const rows = await q<{ address: string; status: string; reason: string | null; kind: string | null }>(
    `${JOB_FAMILY} SELECT "args"->>'address' AS address, "status", "reason", "result"->>'kind' AS kind FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM family) AND "tool" = 'web' AND "action" = 'read' AND "status" IN ('done','failed') ORDER BY "createdAt", "id"`,
    job.organizationId, job.id)
  const good = (r: (typeof rows)[number]): boolean => r.status === 'done' && wasSeen((r.kind ?? 'page') as PageKind)
  const parts = partsAfter(partsOf(s.openParts), {
    read: [...new Set(rows.filter(good).map((r) => r.address))], typed: typedAddresses(job.goal),
    failed: rows.filter((r) => !good(r)).map((r) => ({ address: r.address, why: r.status === 'done' ? `page-says-${r.kind}` : r.reason ?? 'failed' })),
  }, now)
  await q(`UPDATE "CoworkerSchedule" SET "openParts" = $2::jsonb WHERE "id" = $1`, job.scheduleId, JSON.stringify(parts))
  return [answer, partsLine(parts.open)].filter(Boolean).join('\n\n')
}

/** What the next run is told, so that it tries them again. Only addresses the person named or an earlier run read. */
export function tryAgainNote(openParts: unknown): string {
  const open = partsOf(openParts).open
  return open.length === 0 ? '' : `\n\nThese pages could not be read in earlier runs. Try them again: ${open.slice(0, 10).map((p) => p.address).join(' , ')}`
}
