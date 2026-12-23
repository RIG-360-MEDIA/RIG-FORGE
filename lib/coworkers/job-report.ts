/**
 * A report of one job to keep, made only from what is stored: who agreed to what and when, what was read, what was sent and
 * how each step ended. No model writes a word of it. Every line is held against the chained record; a line that tells
 * another story than the record says so.
 */
import { randomUUID } from 'node:crypto'

import { costOfJob, TEAM, type JobCost } from './costs'
import type { CoworkerDb, Query } from './db'
import { noHidden } from './letters'
import { namesFor } from './mates'
import type { Person } from './passkeys'
import { appendRecord, checkChain, FIRST_HASH, type ChainCheck, type RecordRow } from './record'
import { outcomeOf, sameStory, STARTER_WORDS, whatStarted, whyWords, type Outcome, type Starter } from './record-words'
import { isAdmin } from './staff'
import type { Risk } from './tools'
import { actionName } from './visible'

export interface ReportLine {
  id: string; at: Date; coworker: string
  /** The kind of thing, in words this program owns. */
  what: string
  /** The exact step. Null when the reader of the report is not the person whose job it is. */
  words: string | null
  risk: Risk; outcome: Outcome; why: string
  yes: { by: string; at: Date } | null
  no: { by: string; at: Date } | null
  /** What the service itself said when it took it. */
  proof: string | null
  /** It was taken back afterwards. */
  takenBack: boolean
  /** False: it does not fit the chained record, so it may have been changed afterwards. */
  trusted: boolean
}
export interface JobReport {
  id: string; goal: string | null; person: string; coworker: string; project: string | null
  startedAt: Date; startedBy: Starter; startedWords: string; endedAt: Date | null; endedWords: string
  agreed: ReportLine[]; sent: ReportLine[]; done: ReportLine[]; blocked: ReportLine[]; unsure: ReportLine[]; open: ReportLine[]; read: ReportLine[]
  /** Names of the files, emails and pages that were really opened. Null for somebody else's job. */
  opened: string[] | null
  counts: { done: number; blocked: number; unsure: number; open: number; read: number }
  /** What a reader with the firm's checks found, in one line each. */
  looked: string[]
  cost: JobCost
  chain: { ok: boolean; words: string }
  /** The job was too long to show every step. */
  cut: boolean
}

const MOST_STEPS = 2000
const PART = 5000
/** Works every link of the firm's chain out again, part by part. */
export async function chainOf(db: CoworkerDb, orgId: string): Promise<ChainCheck> {
  let after = { seq: 0, hash: FIRST_HASH }
  for (;;) {
    const rows = await db.tx((q) => q<RecordRow>(`SELECT * FROM "CoworkerRecord" WHERE "organizationId" = $1 AND "seq" > $2::bigint ORDER BY "seq" LIMIT ${PART}`, orgId, after.seq))
    const c = checkChain(rows, undefined, after)
    if (!c.ok) return c
    after = { seq: after.seq + rows.length, hash: c.head }
    if (rows.length < PART) return { ok: true, rows: after.seq, head: after.hash }
  }
}
export const chainWords = (c: ChainCheck): string => (c.ok ? `Nothing in this record was changed. All ${c.rows} lines were checked.` : `This record was changed afterwards. The first line that does not fit is number ${c.brokenAt}.`)

interface JobDb { id: string; userId: string; goal: string; coworkerId: string; status: string; createdAt: Date; updatedAt: Date; person: string | null; project: string | null }
interface StepDb { id: string; jobId: string; coworkerId: string; tool: string; action: string; risk: Risk; summary: string; hash: string; status: string; reason: string | null; approvedBy: string | null; createdAt: Date; proof: string | null; back: boolean; opened: Array<{ name?: string }> | null }
interface EventDb { actionId: string; event: string; at: Date; actorId: string; name: string | null; contentHash: string | null }

const ENDED: Readonly<Record<string, string>> = { done: 'It is finished.', failed: 'It ended without finishing.', stopped: 'It was stopped.', unsure: 'It ended, and one thing is not sure.' }
const what = (s: StepDb): string => (s.risk === 'R' ? 'Look something up' : s.risk === 'D' ? 'Make something in the job' : actionName(s.tool, s.action))

/** The person whose job it is gets all of it. An admin gets who, what kind of thing and the outcome, never the words. */
export async function jobReport(db: CoworkerDb, who: Person, jobId: string): Promise<JobReport | null> {
  const got = await db.tx(async (q) => {
    const [job] = await q<JobDb>(
      `SELECT j.*, (SELECT u."name" FROM "User" u WHERE u."id" = j."userId" AND u."organizationId" = $1) AS "person", (SELECT p."name" FROM "Project" p WHERE p."id" = j."projectId" AND p."organizationId" = $1) AS "project"
       FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" = $2 AND j."parentJobId" IS NULL AND j."checkId" IS NULL`, who.orgId, jobId)
    const own = job?.userId === who.userId
    if (!job || (!own && !(await isAdmin(q, who)))) return null
    const steps = await q<StepDb>(
      `${TEAM} SELECT a."id", a."jobId", j."coworkerId", a."tool", a."action", a."risk", a."summary", a."hash", a."status", a."reason", a."approvedBy", a."createdAt", a."proof", EXISTS (SELECT 1 FROM "CoworkerAction" u WHERE u."organizationId" = $1 AND u."undoes" = a."id" AND u."status" = 'done') AS "back", a."cover"->'opened' AS "opened" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
       WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM team) AND a."tool" NOT IN ('plan','results','team','person') ORDER BY a."createdAt" DESC, a."id" DESC LIMIT ${MOST_STEPS + 1}`, who.orgId, jobId)
    const events = await q<EventDb>(
      `${TEAM} SELECT r."actionId", r."event", r."at", r."actorId", r."contentHash", (SELECT u."name" FROM "User" u WHERE u."id" = r."actorId" AND u."organizationId" = $1) AS "name" FROM "CoworkerRecord" r WHERE r."organizationId" = $1 AND r."jobId" IN (SELECT "id" FROM team) AND r."actionId" IS NOT NULL ORDER BY r."seq"`, who.orgId, jobId)
    return { job, own, steps, events, nameOf: await namesFor(q, who.orgId), startedBy: (await whatStarted(q, who.orgId, [jobId])).get(jobId) ?? 'not-known', cost: await costOfJob(q, who.orgId, jobId), looked: await lookedLines(q, who.orgId, jobId, own) }
  })
  if (!got) return null
  const { job, own } = got
  const cut = got.steps.length > MOST_STEPS
  const steps = got.steps.slice(0, MOST_STEPS).reverse()
  const said = new Map<string, EventDb[]>()
  for (const e of got.events) said.set(e.actionId, [...(said.get(e.actionId) ?? []), e])
  const lines = steps.map((s) => lineOf(s, said.get(s.id) ?? [], own, got.nameOf))
  // Anything that is not a plain look-up counts, and so does a look-up that was blocked or is not sure.
  const main = lines.filter((l) => l.risk !== 'R')
  const of = (all: readonly ReportLine[], ...o: Outcome[]): ReportLine[] => all.filter((l) => o.includes(l.outcome))
  const parts = { done: of(main, 'done'), blocked: of(lines, 'blocked', 'not-done'), unsure: of(lines, 'unsure', 'unknown'), open: of(lines, 'open'), read: of(lines.filter((l) => l.risk === 'R'), 'done') }
  const over = Object.hasOwn(ENDED, job.status)
  return {
    id: job.id, goal: own ? job.goal : null, person: job.person ?? 'Someone who left', coworker: got.nameOf(job.coworkerId), project: job.project, startedAt: job.createdAt, startedBy: got.startedBy, startedWords: STARTER_WORDS[got.startedBy],
    endedAt: over ? job.updatedAt : null, endedWords: ENDED[job.status] ?? 'It is still going on.', ...parts, agreed: lines.filter((l) => l.yes !== null || l.no !== null), sent: parts.done.filter((l) => l.risk === 'S'),
    opened: own ? [...new Set(steps.flatMap((s) => (Array.isArray(s.opened) ? s.opened : [])).map((o) => noHidden(String(o.name ?? ''))).filter((n) => n !== ''))] : null,
    counts: { done: parts.done.length, blocked: parts.blocked.length, unsure: parts.unsure.length, open: parts.open.length, read: parts.read.length }, looked: got.looked, cost: got.cost, cut,
    chain: ((c) => ({ ok: c.ok, words: chainWords(c) }))(await chainOf(db, who.orgId)),
  }
}

function lineOf(s: StepDb, events: readonly EventDb[], own: boolean, nameOf: (id: string) => string): ReportLine {
  const by = (event: string[]): { by: string; at: Date; id: string } | null => { const e = events.filter((x) => event.includes(x.event)).at(-1); return e ? { by: e.name ?? 'Someone who left', at: e.at, id: e.actorId } : null }
  const [yes, no] = [by(['approved']), by(['rejected'])]
  // The yes is told as the record holds it. What stands in the step itself must say the same, down to its exact content.
  const trusted = sameStory(s.status, events.map((e) => e.event)) && events.every((e) => e.contentHash === null || e.contentHash === s.hash) && (yes?.id ?? null) === s.approvedBy
  return {
    id: s.id, at: s.createdAt, coworker: nameOf(s.coworkerId), what: what(s), words: own ? noHidden(s.summary) : null, risk: s.risk, outcome: trusted ? outcomeOf(s.status) : 'unsure',
    why: trusted ? whyWords(s.status, s.reason) : 'This line does not fit the chained record. Please check it.', yes: yes && { by: yes.by, at: yes.at }, no: no && { by: no.by, at: no.at }, proof: own && s.proof ? noHidden(s.proof) : null, takenBack: s.back, trusted,
  }
}

async function lookedLines(q: Query, orgId: string, jobId: string, own: boolean): Promise<string[]> {
  const rows = await q<{ name: string; kind: string; checks: number | null; open: number }>(
    `SELECT l."name", l."kind", jsonb_array_length(l."result"->'checks') AS "checks", (SELECT count(*)::int FROM jsonb_array_elements(l."result"->'checks') c WHERE c->>'state' IN ('faults','missing')) AS "open"
     FROM "CoworkerLookOver" l WHERE l."organizationId" = $1 AND l."jobId" = $2 AND l."status" = 'done' ORDER BY l."startedAt", l."id"`, orgId, jobId)
  return rows.map((r) => `${r.kind === 'answer' ? 'The answer' : own ? r.name : 'A file'}: ${(r.checks ?? 0) === 0 ? 'it could not be looked over' : `${r.checks} of the firm’s checks, ${r.open === 0 ? 'nothing found' : `${r.open} did not fit`}`}`)
}

/** "Make a Word file of this". The worker makes it (job-report-file.ts). Asking again makes a new one. */
export async function askReport(db: CoworkerDb, who: Person, jobId: string, now = new Date()): Promise<boolean> {
  return db.tx(async (q) => {
    const [job] = await q<{ userId: string }>(`SELECT "userId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "parentJobId" IS NULL AND "checkId" IS NULL`, who.orgId, jobId)
    if (!job || (job.userId !== who.userId && !(await isAdmin(q, who)))) return false
    await q(`INSERT INTO "CoworkerReport" ("id","organizationId","userId","jobId","status","askedAt") VALUES ($1,$2,$3,$4,'asked',$5::timestamptz)
      ON CONFLICT ("organizationId","userId","jobId") DO UPDATE SET "status" = 'asked', "tries" = 0, "askedAt" = $5::timestamptz, "bytes" = NULL WHERE "CoworkerReport"."status" IN ('done','failed')`, randomUUID(), who.orgId, who.userId, jobId, now.toISOString())
    return true
  })
}
/** The finished file, or how far it is. Taking it is written into the record. */
export async function takeReport(db: CoworkerDb, who: Person, jobId: string, now = new Date()): Promise<{ state: 'none' | 'making' | 'failed' } | { state: 'ready'; bytes: Buffer }> {
  return db.tx(async (q) => {
    const [r] = await q<{ status: string; bytes: Uint8Array | null }>(`SELECT "status","bytes" FROM "CoworkerReport" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" = $3`, who.orgId, who.userId, jobId)
    if (!r) return { state: 'none' as const }
    if (r.status !== 'done' || !r.bytes) return { state: r.status === 'failed' ? 'failed' as const : 'making' as const }
    await appendRecord(q, { orgId: who.orgId, event: 'report-downloaded', jobId, actorId: who.userId, summary: 'a report of this job' }, now)
    return { state: 'ready' as const, bytes: Buffer.from(r.bytes) }
  })
}
