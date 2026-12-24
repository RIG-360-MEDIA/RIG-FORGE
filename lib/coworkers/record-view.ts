/**
 * The record as a person can read it: day, who, what was asked, what became of it. Each line has one outcome. A person
 * sees their own lines with the words in them. An admin sees who, what kind of thing and the outcome of everyone's, never
 * the words of someone else.
 */
import { actionName } from './visible'
import type { CoworkerDb, Query } from './db'
import { namesFor } from './mates'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { OUTCOME_WORDS, outcomeOf, sameStory, STARTER_WORDS, statusesOf, whatStarted, whyWords, type Outcome, type Starter } from './record-words'
import { isAdmin } from './staff'
import { TOOL_NAMES } from './switches'

export interface RecordLine {
  id: string; at: Date; who: string; coworker: string
  /** The kind of thing, in words this program owns. */
  what: string
  /** The person's own words and details. Null for a colleague's line. */
  words: string | null; goal: string | null
  project: string | null; outcome: Outcome; why: string; saidYes: string | null
  /** What started the job, from the record alone. Never a guess. */
  startedBy: Starter
  /** It started by itself, and up to then the person had neither written nor said yes to anything in it. */
  alone: boolean
  jobId: string | null
}
export interface RecordAsk { firm: boolean; outcome?: Outcome | null; alone?: boolean; /** Also what was only looked at. */ reads?: boolean; before?: string | null; /** Whole days in India, both included. */ from?: string | null; to?: string | null; userId?: string | null; projectId?: string | null }

const whatOf = (tool: string, action: string): string => { const n = actionName(tool, action); return n.endsWith(`(${tool})`) ? TOOL_NAMES[tool] ?? 'Something else' : n }

export const PAGE = 50
interface Db { id: string; createdAt: Date; tool: string; action: string; summary: string; status: string; reason: string | null; userId: string; person: string | null; coworkerId: string; goal: string; project: string | null; alone: boolean; rootId: string; events: string[]; approver: string | null }

async function linesOf(q: Query, who: Person, ask: RecordAsk, limit: number): Promise<RecordLine[]> {
  const nameOf = await namesFor(q, who.orgId)
  const [at, id] = (ask.before ?? '').split('|')
  const statuses = ask.outcome ? statusesOf(ask.outcome) : null
  const rows = await q<Db>(
    `SELECT * FROM (SELECT a."id", a."createdAt", a."tool", a."action", a."summary", a."status", a."reason", j."userId", j."coworkerId", r."id" AS "rootId", r."goal",
         (SELECT u."name" FROM "User" u WHERE u."id" = j."userId" AND u."organizationId" = $1) AS "person", (SELECT p."name" FROM "Project" p WHERE p."id" = j."projectId" AND p."organizationId" = $1) AS "project",
         (SELECT u."name" FROM "User" u WHERE u."id" = a."approvedBy" AND u."organizationId" = $1) AS "approver",
         ARRAY(SELECT x."event" FROM "CoworkerRecord" x WHERE x."organizationId" = $1 AND x."jobId" = a."jobId" AND x."actionId" = a."id" ORDER BY x."seq") AS "events",
         (EXISTS (SELECT 1 FROM "CoworkerRecord" x WHERE x."organizationId" = $1 AND x."jobId" = r."id" AND x."event" LIKE 'job-started-by-%') AND a."approvedBy" IS NULL AND NOT EXISTS (SELECT 1 FROM "CoworkerRecord" x JOIN "CoworkerJob" f ON f."organizationId" = $1 AND f."id" = x."jobId" WHERE x."organizationId" = $1 AND x."event" IN ('person-said','approved','rejected','done-by-person','answered') AND x."at" <= a."createdAt" AND (x."jobId" = r."id" OR f."parentJobId" = r."id"))) AS "alone"
       FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
       CROSS JOIN LATERAL (WITH RECURSIVE up AS (SELECT j."id", j."parentJobId", j."goal", j."scheduleId" UNION SELECT p."id", p."parentJobId", p."goal", p."scheduleId" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1) SELECT * FROM up WHERE "parentJobId" IS NULL LIMIT 1) r
       WHERE a."organizationId" = $1 AND ($3::boolean OR j."userId" = $2) AND j."checkId" IS NULL AND a."tool" NOT IN ('plan','results','team','person') AND ($4::text[] IS NULL OR a."status" = ANY($4::text[]))
         AND ($5::boolean OR a."risk" IN ('C','S','X') OR a."status" = 'refused') AND ($6::timestamptz IS NULL OR (a."createdAt", a."id") < ($6::timestamptz, $7::text))
         AND ($10::date IS NULL OR a."createdAt" >= $10::date::timestamp AT TIME ZONE 'Asia/Kolkata') AND ($11::date IS NULL OR a."createdAt" < ($11::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND ($12::text IS NULL OR j."userId" = $12) AND ($13::text IS NULL OR j."projectId" = $13)) s
     WHERE NOT $8::boolean OR "alone" ORDER BY "createdAt" DESC, "id" DESC LIMIT $9::int`,
    who.orgId, who.userId, ask.firm, statuses, ask.reads ?? false, at || null, id ?? '', ask.alone ?? false, limit, ask.from ?? null, ask.to ?? null, ask.userId || null, ask.projectId || null)
  const by = await whatStarted(q, who.orgId, rows.map((r) => r.rootId))
  return rows.map((r): RecordLine => {
    const own = r.userId === who.userId
    const trusted = sameStory(r.status, r.events)
    return {
      id: r.id, at: r.createdAt, who: r.person ?? 'Someone who left', coworker: nameOf(r.coworkerId), what: whatOf(r.tool, r.action), words: own ? r.summary : null, goal: own ? r.goal : null, project: r.project,
      outcome: trusted ? outcomeOf(r.status) : 'unsure', why: trusted ? whyWords(r.status, r.reason) : 'This line does not match the chained record. Please check it.', saidYes: r.approver, startedBy: by.get(r.rootId) ?? 'not-known', alone: r.alone, jobId: own ? r.rootId : null,
    }
  })
}

/** `firm` only counts for an admin. Anyone else always gets their own lines. */
export async function recordOf(db: CoworkerDb, who: Person, ask: RecordAsk): Promise<{ lines: RecordLine[]; more: string | null; isAdmin: boolean; /** To pick from, for an admin. */ people: Array<{ id: string; name: string }> }> {
  return db.tx(async (q) => {
    const admin = await isAdmin(q, who)
    const got = await linesOf(q, who, { ...ask, firm: ask.firm && admin }, PAGE + 1)
    const lines = got.slice(0, PAGE)
    const last = lines.at(-1)
    const people = admin ? await q<{ id: string; name: string }>(`SELECT "id","name" FROM "User" WHERE "organizationId" = $1 AND "id" IN (SELECT "userId" FROM "CoworkerJob" WHERE "organizationId" = $1) ORDER BY "name" LIMIT 500`, who.orgId) : []
    return { people, lines, more: got.length > PAGE && last ? `${last.at.toISOString()}|${last.id}` : null, isAdmin: admin }
  })
}

export const MOST_LINES = 5000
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
      ...lines.map((l) => [time(l.at), l.who, l.coworker, l.what, l.words ?? '', OUTCOME_WORDS[l.outcome], l.why, l.saidYes ?? '', l.project ?? '', STARTER_WORDS[l.startedBy], l.alone ? 'Yes' : '']),
      ...(got.length > MOST_LINES ? [[`Only the newest ${MOST_LINES} lines are here.`]] : []),
    ]
    await appendRecord(q, { orgId: who.orgId, event: 'record-downloaded', jobId: null, actorId: who.userId, summary: `${lines.length} lines, ${firm ? 'the whole firm' : 'their own'}` }, now)
    // The mark at the start makes Excel read Hindi right.
    return { csv: `\uFEFF${table.map((r) => r.map(safeCell).join(',')).join('\r\n')}\r\n`, lines: lines.length, cut: got.length > MOST_LINES }
  })
}
