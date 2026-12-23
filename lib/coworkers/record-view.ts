/**
 * The record as a person can read it: day, who, what was asked, what became of it. Each line has one outcome. A person
 * sees their own lines with the words in them. An admin sees who, what kind of thing and the outcome of everyone's, never
 * the words of someone else.
 */
import { actionName } from './visible'
import type { CoworkerDb, Query } from './db'
import { namesFor } from './mates'
import type { Person } from './passkeys'
import { appendRecord, checkChain, FIRST_HASH, type ChainCheck, type RecordRow } from './record'
import { REFUSALS } from './refusals'
import { isAdmin } from './staff'
import { TOOL_NAMES } from './switches'

/** `not-done`: it certainly did not happen. `unknown`: a state this page has no words for. It is never shown as done. */
export type Outcome = 'done' | 'blocked' | 'not-done' | 'waiting' | 'unsure' | 'unknown'
export interface RecordLine {
  id: string; at: Date; who: string; coworker: string
  /** The kind of thing, in words this program owns. */
  what: string
  /** The person's own words and details. Null for a colleague's line. */
  words: string | null; goal: string | null
  project: string | null; outcome: Outcome; why: string; saidYes: string | null
  /** What started the job. */
  startedBy: 'person' | 'schedule'
  /** It started by itself, and up to then the person had neither written nor said yes to anything in it. */
  alone: boolean
  jobId: string | null
}
export interface RecordAsk { firm: boolean; outcome?: Outcome | null; alone?: boolean; /** Also what was only looked at. */ reads?: boolean; before?: string | null }

const OUTCOMES: Record<string, Outcome> = { done: 'done', refused: 'blocked', rejected: 'blocked', failed: 'not-done', expired: 'not-done', cancelled: 'not-done', waiting: 'waiting', approved: 'waiting', running: 'waiting', unsure: 'unsure' }
export const outcomeOf = (status: string): Outcome => OUTCOMES[status] ?? 'unknown'

const WHY: Record<string, string> = {
  read: 'Only looked something up, which needs no OK.', draft: 'Only made a draft, which needs no OK.', 'allow-rule': 'Your firm allows this one change without asking.',
  change: 'It changes something, so it needs an OK.', send: 'It leaves the firm, so it needs an OK each time.', delete: 'It deletes something, so it needs an OK each time.', senior: 'Your firm wants a senior to OK this.',
  'leaving-check': 'It would have used an address or details that nobody gave, after reading text from outside.', repeat: 'The same thing was already asked for in this job.', question: 'It asked a question.', plan: 'It showed its plan first.', 'plan-first': 'The plan was not agreed yet.',
  'does-not-fit': 'A second look found that nobody asked for this.', rejected: 'The person said no.', 'said-no': 'The person had already said no to exactly this.', 'done-by-person': 'The person did it themselves, so the coworker did not.', expired: 'Nobody answered in time.', 'person-left': 'The person no longer works here.', 'job-stopped': 'The job was stopped.', 'switched-off': 'An admin had turned this off.',
  'tool-changed': 'The tool changed after the OK, so it was not used.', 'changed-since-yes': 'Something changed after the OK, so it was not done.', interrupted: 'It was cut off halfway.', 'no-answer': 'No answer came back.', 'job-out-of-time': 'The job ran out of time.', 'job-out-of-steps': 'The job used all its steps.', 'tool-error': 'The tool did not work.',
  'unknown-risk': 'Forge did not know how risky this is, so it was not allowed.', 'only-for-helpers': 'Only a helper may do this.', 'asked-enough': 'It had asked often enough.', 'did-not-happen': 'It was checked later: it did not happen.', 'looked-again': 'It was checked later.', 'tool-said': 'The other side said so.',
}
const BY_OUTCOME: Record<Outcome, string> = { done: 'Allowed.', blocked: 'Not allowed here.', 'not-done': 'It did not work.', waiting: 'Still open.', unsure: 'No clear answer came back. Please check.', unknown: 'Forge has no words for what became of this.' }
/** Plain words for the stored reason. An unknown one is never shown raw: it may hold words from outside. */
export function whyOf(status: string, reason: string | null): string {
  const o = outcomeOf(status)
  const id = (reason ?? '').split(':')[0]!
  if (Object.hasOwn(REFUSALS, id)) return `Coworkers never do this: ${REFUSALS[id as keyof typeof REFUSALS]}.`
  // Why it was asked says nothing about why it failed.
  if ((o === 'not-done' || o === 'unsure') && ['read', 'draft', 'change', 'send', 'delete', 'repeat', 'senior', 'allow-rule', 'leaving-check'].includes(id)) return BY_OUTCOME[o]
  return WHY[id] ?? BY_OUTCOME[o]
}
const whatOf = (tool: string, action: string): string => { const n = actionName(tool, action); return n.endsWith(`(${tool})`) ? TOOL_NAMES[tool] ?? 'Something else' : n }

export const PAGE = 50
interface Db { id: string; createdAt: Date; tool: string; action: string; summary: string; status: string; reason: string | null; userId: string; person: string | null; coworkerId: string; goal: string; project: string | null; scheduled: boolean; alone: boolean; rootId: string; lastEvent: string | null; approver: string | null }

/** What the last word in the chained record says. When the two tell different stories, the line is not to be trusted. */
const FITS: Record<string, readonly string[]> = { done: ['done', 'answered', 'asked', 'started'], refused: ['refused'], rejected: ['rejected', 'done-by-person'], failed: ['failed'], expired: ['expired'], cancelled: ['cancelled'], unsure: ['unsure'] }
const told = (r: Db): boolean => FITS[r.status] === undefined || (r.lastEvent !== null && FITS[r.status]!.includes(r.lastEvent))

async function linesOf(q: Query, who: Person, ask: RecordAsk, limit: number): Promise<RecordLine[]> {
  const nameOf = await namesFor(q, who.orgId)
  const [at, id] = (ask.before ?? '').split('|')
  const statuses = ask.outcome ? Object.entries(OUTCOMES).filter(([, o]) => o === ask.outcome).map(([s]) => s) : null
  const rows = await q<Db>(
    `SELECT * FROM (SELECT a."id", a."createdAt", a."tool", a."action", a."summary", a."status", a."reason", j."userId", j."coworkerId", r."id" AS "rootId", r."goal", (r."scheduleId" IS NOT NULL) AS "scheduled",
         (SELECT u."name" FROM "User" u WHERE u."id" = j."userId" AND u."organizationId" = $1) AS "person", (SELECT p."name" FROM "Project" p WHERE p."id" = j."projectId" AND p."organizationId" = $1) AS "project",
         (SELECT u."name" FROM "User" u WHERE u."id" = a."approvedBy" AND u."organizationId" = $1) AS "approver",
         (SELECT x."event" FROM "CoworkerRecord" x WHERE x."organizationId" = $1 AND x."jobId" = a."jobId" AND x."actionId" = a."id" ORDER BY x."seq" DESC LIMIT 1) AS "lastEvent",
         (r."scheduleId" IS NOT NULL AND a."approvedBy" IS NULL AND NOT EXISTS (SELECT 1 FROM "CoworkerRecord" x JOIN "CoworkerJob" f ON f."organizationId" = $1 AND f."id" = x."jobId" WHERE x."organizationId" = $1 AND x."event" IN ('person-said','approved','rejected','done-by-person','answered') AND x."at" <= a."createdAt" AND (x."jobId" = r."id" OR f."parentJobId" = r."id"))) AS "alone"
       FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
       CROSS JOIN LATERAL (WITH RECURSIVE up AS (SELECT j."id", j."parentJobId", j."goal", j."scheduleId" UNION SELECT p."id", p."parentJobId", p."goal", p."scheduleId" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1) SELECT * FROM up WHERE "parentJobId" IS NULL LIMIT 1) r
       WHERE a."organizationId" = $1 AND ($3::boolean OR j."userId" = $2) AND a."tool" NOT IN ('plan','results','team','person') AND ($4::text[] IS NULL OR a."status" = ANY($4::text[]))
         AND ($5::boolean OR a."risk" IN ('C','S','X') OR a."status" = 'refused') AND ($6::timestamptz IS NULL OR (a."createdAt", a."id") < ($6::timestamptz, $7::text))) s
     WHERE NOT $8::boolean OR "alone" ORDER BY "createdAt" DESC, "id" DESC LIMIT $9::int`,
    who.orgId, who.userId, ask.firm, statuses, ask.reads ?? false, at || null, id ?? '', ask.alone ?? false, limit)
  return rows.map((r): RecordLine => {
    const own = r.userId === who.userId
    const outcome = told(r) ? outcomeOf(r.status) : 'unsure'
    return {
      id: r.id, at: r.createdAt, who: r.person ?? 'Someone who left', coworker: nameOf(r.coworkerId), what: whatOf(r.tool, r.action), words: own ? r.summary : null, goal: own ? r.goal : null, project: r.project,
      outcome, why: told(r) ? whyOf(r.status, r.reason) : 'This line does not match the chained record. Please check it.', saidYes: r.approver, startedBy: r.scheduled ? 'schedule' : 'person', alone: r.alone, jobId: own ? r.rootId : null,
    }
  })
}

/** `firm` only counts for an admin. Anyone else always gets their own lines. */
export async function recordOf(db: CoworkerDb, who: Person, ask: RecordAsk): Promise<{ lines: RecordLine[]; more: string | null; isAdmin: boolean }> {
  return db.tx(async (q) => {
    const admin = await isAdmin(q, who)
    const got = await linesOf(q, who, { ...ask, firm: ask.firm && admin }, PAGE + 1)
    const lines = got.slice(0, PAGE)
    const last = lines.at(-1)
    return { lines, more: got.length > PAGE && last ? `${last.at.toISOString()}|${last.id}` : null, isAdmin: admin }
  })
}

const PART = 5000
/** Reads the firm's whole chain, part by part, and works every link out again. */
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

export const MOST_LINES = 5000
const SAID: Record<Outcome, string> = { done: 'Done', blocked: 'Blocked', 'not-done': 'Did not happen', waiting: 'Still open', unsure: 'Not sure', unknown: 'Not known' }
/** A cell that begins like a formula would run in Excel. A quote before it keeps it text. */
export const safeCell = (v: string): string => { const t = /^[\s]*[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t }

/** The newest lines as a table. Taking it is written into the record itself. */
export async function recordFile(db: CoworkerDb, who: Person, ask: RecordAsk, now = new Date()): Promise<{ csv: string; lines: number; cut: boolean }> {
  return db.tx(async (q) => {
    const firm = ask.firm && (await isAdmin(q, who))
    const got = await linesOf(q, who, { ...ask, firm, before: null }, MOST_LINES + 1)
    const lines = got.slice(0, MOST_LINES)
    const time = (d: Date): string => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ')
    const table = [
      ['When (Indian time)', 'Person', 'Coworker', 'What', 'Details', 'Outcome', 'Why', 'OK given by', 'Project', 'Started by', 'Nobody was watching'],
      ...lines.map((l) => [time(l.at), l.who, l.coworker, l.what, l.words ?? '', SAID[l.outcome], l.why, l.saidYes ?? '', l.project ?? '', l.startedBy === 'schedule' ? 'A repeating job' : 'The person', l.alone ? 'Yes' : '']),
      ...(got.length > MOST_LINES ? [[`Only the newest ${MOST_LINES} lines are here.`]] : []),
    ]
    await appendRecord(q, { orgId: who.orgId, event: 'record-downloaded', jobId: null, actorId: who.userId, summary: `${lines.length} lines, ${firm ? 'the whole firm' : 'their own'}` }, now)
    // The mark at the start makes Excel read Hindi right.
    return { csv: `\uFEFF${table.map((r) => r.map(safeCell).join(',')).join('\r\n')}\r\n`, lines: lines.length, cut: got.length > MOST_LINES }
  })
}
