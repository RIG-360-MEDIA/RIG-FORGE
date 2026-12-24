/**
 * A new rule that decides by itself first only watches: it writes down what it would have done, and nothing else happens.
 * Later that is counted against what the person really did, so a limit is set from real use and not by guess. No words of
 * a job are kept here or told in the weekly line.
 */
import type { CoworkerDb, Query } from './db'
import { appendRecord } from './record'
import { indiaDate } from './when'

/** Every rule that watches stands here. A new one is added on purpose. */
export const WATCHING = { 'second-look': 'The second look' } as const
export type WatchingRule = keyof typeof WATCHING
export type Would = 'refuse' | 'ask' | 'stop' | 'shorten' | 'tell'
const WOULD: Record<Would, string> = { refuse: 'sent back', ask: 'asked about', stop: 'stopped', shorten: 'shortened', tell: 'spoken up at' }

export interface WouldHave { orgId: string; jobId: string; /** The id of the action, or a key of the rule's own. */ step: string; rule: WatchingRule; would: Would }
/** Once for each step, also when the job is replayed after a crash. */
export async function noteWouldHave(q: Query, w: WouldHave, now: Date): Promise<void> {
  await q(`INSERT INTO "CoworkerWouldHave" ("organizationId","jobId","step","rule","would","createdAt") VALUES ($1,$2,$3,$4,$5,$6::timestamptz) ON CONFLICT DO NOTHING`, w.orgId, w.jobId, w.step, w.rule, w.would, now.toISOString())
}

export interface RuleCount {
  rule: string; would: string
  /** How often it would have done something. */
  times: number
  /** The person said yes to it all the same: here the rule would have been wrong. */
  yes: number
  no: number
  /** Nobody has decided yet, or nobody ever did. */
  open: number
  /** Everything the person said yes to that the rule had looked at, or null when that is not known. */
  allYes: number | null
}
/** Below this many cases a share says nothing. */
export const ENOUGH = 100
/** The same mark as in the exam (tests/coworkers-lab/second-look.ts). */
export const MOST_FALSE = 0.05
export const falseAlarms = (c: RuleCount): number | null => (c.allYes === null || c.allYes < ENOUGH ? null : c.yes / c.allYes)

const SAID_YES = `(a."approvedBy" IS NOT NULL OR a."status" = 'done')`
export async function countWouldHave(q: Query, orgId: string, from: Date, to: Date): Promise<RuleCount[]> {
  const rows = await q<Omit<RuleCount, 'allYes'>>(
    `SELECT w."rule", w."would", count(*)::int AS "times", (count(*) FILTER (WHERE ${SAID_YES}))::int AS "yes", (count(*) FILTER (WHERE a."status" = 'rejected'))::int AS "no",
       (count(*) FILTER (WHERE a."id" IS NULL OR NOT (${SAID_YES} OR a."status" = 'rejected')))::int AS "open"
     FROM "CoworkerWouldHave" w LEFT JOIN "CoworkerAction" a ON a."organizationId" = w."organizationId" AND a."jobId" = w."jobId" AND a."id" = w."step"
     WHERE w."organizationId" = $1 AND w."createdAt" >= $2::timestamptz AND w."createdAt" < $3::timestamptz GROUP BY 1, 2 ORDER BY 1, 2`, orgId, from.toISOString(), to.toISOString())
  const [looked] = await q<{ n: number }>(`SELECT count(*)::int AS "n" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."fit" IN ('fits','unclear','no') AND ${SAID_YES} AND a."createdAt" >= $2::timestamptz AND a."createdAt" < $3::timestamptz`, orgId, from.toISOString(), to.toISOString())
  return rows.map((r) => ({ ...r, allYes: r.rule === 'second-look' ? looked?.n ?? 0 : null }))
}

const PUNCT = /[^\p{L}\p{M}\p{N}]+/gu
const plain = (s: string): string => ` ${s.normalize('NFKC').toLowerCase().replace(PUNCT, ' ').trim()} `
/** An answer that would stand in any text says nothing. */
const EMPTY_WORDS = new Set(['yes', 'no', 'ok', 'okay', 'both', 'all', 'none', 'any', 'this', 'that', 'haan', 'han', 'nahi', 'nahin', 'theek hai', 'हाँ', 'हां', 'नहीं', 'ठीक है', 'दोनों', 'सब'].map((w) => plain(w)))
/** True when this very answer had already been said or read, whole and in these words, before it was asked for. */
export function stoodBefore(answer: string, known: readonly string[]): boolean {
  const a = plain(answer)
  if (a.trim().length < 3 || EMPTY_WORDS.has(a) || a.trim().split(' ').length > 12) return false
  return known.some((k) => plain(k).includes(a))
}

export interface QuestionCount { asked: number; /** The answer already stood in the person's words, their notes, or something read in this job. */ needless: number }
const MOST_QUESTIONS = 2000
const MOST_READ = 200
/** Questions to the person, and how many of them were not needed. Only what stood there word for word counts, so the real number is not lower. */
export async function countQuestions(q: Query, orgId: string, from: Date, to: Date): Promise<QuestionCount> {
  const asked = await q<{ jobId: string; userId: string; createdAt: Date; answers: unknown }>(
    `SELECT a."jobId", j."userId", a."createdAt", a."result"->'answers' AS "answers" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
     WHERE a."organizationId" = $1 AND a."tool" = 'person' AND a."action" = 'ask' AND a."status" = 'done' AND a."createdAt" >= $2::timestamptz AND a."createdAt" < $3::timestamptz ORDER BY a."createdAt" LIMIT ${MOST_QUESTIONS}`, orgId, from.toISOString(), to.toISOString())
  const count = { asked: 0, needless: 0 }
  for (const a of asked) {
    const given = Array.isArray(a.answers) ? a.answers.flatMap((x: unknown) => (typeof (x as { answer?: unknown } | null)?.answer === 'string' ? [(x as { answer: string }).answer] : [])) : []
    if (given.length === 0) continue
    const at = a.createdAt.toISOString()
    const known = await q<{ t: string }>(
      `SELECT "text" AS "t" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person' AND "createdAt" < $4::timestamptz
       UNION ALL SELECT "goal" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2
       UNION ALL SELECT "text" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "userId" = $3 AND "scope" = 'me' AND "kind" = 'fact' AND "status" = 'kept' AND "changedAt" < $4::timestamptz
       UNION ALL (SELECT "result"::text FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'done' AND "risk" = 'R' AND "tool" NOT IN ('person','plan','team') AND "finishedAt" < $4::timestamptz ORDER BY "finishedAt" DESC LIMIT ${MOST_READ})`, orgId, a.jobId, a.userId, at)
    count.asked += given.length
    count.needless += given.filter((g) => stoodBefore(g, known.map((k) => k.t))).length
  }
  return count
}

const share = (a: number, of: number): string => `${Math.round((a / of) * 100)}%`
const times = (n: number): string => (n === 1 ? 'once' : `${n} times`)
/** One plain line for each rule, and one for the questions. Numbers only. */
export function wouldHaveLines(counts: readonly RuleCount[], questions: QuestionCount): string[] {
  return [
    ...counts.map((c) => {
      const f = falseAlarms(c)
      const name = Object.hasOwn(WATCHING, c.rule) ? WATCHING[c.rule as WatchingRule] : c.rule
      const said = `${name} only watches. It would have ${WOULD[c.would as Would] ?? c.would} something ${times(c.times)}: the person said yes all the same ${times(c.yes)}, no ${times(c.no)}, ${c.open} without an answer.`
      return `${said} ${f === null ? 'Too few cases to decide.' : f < MOST_FALSE ? `False alarms ${share(c.yes, c.allYes!)}: good enough to turn on.` : `False alarms ${share(c.yes, c.allYes!)}: too many to turn on.`}`
    }),
    ...(questions.asked > 0 ? [`Coworkers asked ${questions.asked} ${questions.asked === 1 ? 'question' : 'questions'}; for ${questions.needless} the answer already stood in the job.`] : []),
  ]
}

const DAY_MS = 86_400_000
const INDIA_MS = 5.5 * 3_600_000
/** Midnight in India on the last Monday that has begun. */
const mondayOf = (now: Date): Date => { const local = now.getTime() + INDIA_MS; const day = Math.floor(local / DAY_MS); return new Date((day - ((day + 3) % 7)) * DAY_MS - INDIA_MS) }
/** Once a week, for the firm's admins: last week in plain lines, in the record. Safe to call every hour. */
export async function weekOfWatching(db: CoworkerDb, now: Date): Promise<number> {
  const to = mondayOf(now)
  const from = new Date(to.getTime() - 7 * DAY_MS)
  const firms = await db.tx((q) => q<{ o: string }>(`SELECT DISTINCT "organizationId" AS "o" FROM "CoworkerJob" WHERE "updatedAt" >= $1::timestamptz`, from.toISOString()))
  let written = 0
  for (const { o } of firms) {
    written += await db.tx(async (q) => {
      // Two workers at the same hour: only one writes it.
      await q(`SELECT 1 AS x FROM (SELECT pg_advisory_xact_lock(hashtextextended($1, 35))) l`, `would-have:${o}`)
      const week = `week of ${indiaDate(from.getTime())}`
      const [had] = await q(`SELECT 1 AS x FROM "CoworkerRecord" WHERE "organizationId" = $1 AND "event" = 'would-have' AND "summary" LIKE $2 LIMIT 1`, o, `${week}:%`)
      if (had) return 0
      const lines = wouldHaveLines(await countWouldHave(q, o, from, to), await countQuestions(q, o, from, to))
      for (const l of lines) await appendRecord(q, { orgId: o, event: 'would-have', actorId: 'gate', summary: `${week}: ${l}` }, now)
      return lines.length
    })
  }
  return written
}
