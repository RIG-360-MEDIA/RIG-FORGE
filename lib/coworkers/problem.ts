/**
 * "Report a problem" (C1). The person picks what goes along with it. Without a tick only the number of the job, its times and
 * the kinds of faults go. They see exactly what will be sent, and only that can be sent: the check over it is made again when
 * they press. It is kept in a table for RIG; no mail leaves Forge.
 */
import { randomUUID } from 'node:crypto'

import { canonicalJson, sha256Hex } from './canonical'
import { TEAM } from './costs'
import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'
import { appendRecord, cutText } from './record'
import { OUTCOME_WORDS, outcomeOf, WHY_KNOWN, whyWords } from './record-words'
import { TOOL_NAMES } from './switches'
import { hasBell } from './take-away'

export const ALONG = ['question', 'answer', 'steps', 'files', 'talk'] as const
export type Along = (typeof ALONG)[number]
export const ALONG_WORDS: Readonly<Record<Along, string>> = { question: 'What you asked', answer: 'The answer', steps: 'What was done, step by step', files: 'The names of the files, not the files', talk: 'Everything you and the coworker wrote in this job' }
export interface Sent {
  job: string; status: string; asked: string; changed: string; coworkers: number; steps: number
  /** Kinds of faults, in words of this program. */
  faults: Array<{ what: string; how: string; n: number }>
  /** What the person typed for RIG now. */
  words: string | null
  question?: string; answer?: string | null; done?: string[]; files?: string[]; talk?: Array<{ from: 'you' | 'coworker'; text: string }>
}
export type ProblemFailure = 'not-found' | 'content-changed' | 'too-many-today' | 'too-long'
export interface ProblemView { id: string; jobId: string; at: Date; status: 'new' | 'seen' | 'closed'; reply: string | null; sent: Sent }
export interface RigProblem extends ProblemView { firm: string }

const A_DAY = 20
export const WORDS_MAX = 2000
const TOO_LONG = 500_000
const own = (a: string, b: string): string => `SELECT * FROM "CoworkerJob" WHERE "organizationId" = ${a} AND "id" = $2 AND "userId" = ${b} AND "parentJobId" IS NULL AND "checkId" IS NULL`

const MODEL_FAULTS: Readonly<Record<string, string>> = { 'too-long': 'The text was too long for it.', 'stronger-too-long': 'The text was too long for it.', stopped: 'It was stopped.', interrupted: 'It was cut off.', TimeoutError: 'It did not answer in time.', AbortError: 'It did not answer in time.' }
/** The kind stands behind it for RIG. A name that no program gives is left out. */
const modelFault = (reason: string | null): string => MODEL_FAULTS[reason ?? ''] ?? `It gave no good answer${reason && /^[A-Z][A-Za-z]{2,30}$/.test(reason) ? ` (${reason})` : ''}.`

async function make(q: Query, who: Person, jobId: string, along: readonly Along[], words: string): Promise<Sent | null> {
  const [j] = await q<{ status: string; goal: string; answer: string | null; createdAt: Date; updatedAt: Date }>(own('$1', '$3'), who.orgId, jobId, who.userId)
  if (!j) return null
  const steps = await q<{ tool: string; status: string; reason: string | null; summary: string }>(`${TEAM} SELECT "tool","status","reason","summary" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM team) ORDER BY "createdAt","id" LIMIT 1000`, who.orgId, jobId)
  const calls = await q<{ reason: string | null }>(`${TEAM} SELECT "reason" FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "status" = 'failed' AND "jobId" IN (SELECT "id" FROM team) LIMIT 1000`, who.orgId, jobId)
  const [team] = await q<{ n: number }>(`${TEAM} SELECT count(*)::int AS n FROM team`, who.orgId, jobId)
  const counts = new Map<string, { what: string; how: string; n: number }>()
  const count = (what: string, how: string): void => { const k = `${what}\n${how}`; counts.set(k, { what, how, n: (counts.get(k)?.n ?? 0) + 1 }) }
  // A reason that this program has no words for may hold words from outside. Then only how it ended is said.
  for (const s of steps) if (!['done', 'open'].includes(outcomeOf(s.status))) count(TOOL_NAMES[s.tool] ?? 'A tool of your company', WHY_KNOWN.includes((s.reason ?? '').split(':')[0]!) ? whyWords(s.status, s.reason) : `${OUTCOME_WORDS[outcomeOf(s.status)]}.`)
  for (const c of calls) count('The model', modelFault(c.reason))
  const talk = along.includes('talk') ? await q<{ role: string; text: string }>(`SELECT "role","text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" IN ('person','coworker') ORDER BY "createdAt","id" LIMIT 500`, who.orgId, jobId) : []
  const files = along.includes('files') ? await q<{ name: string }>(`SELECT "name" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 AND "source" <> 'computer' ORDER BY "no" NULLS LAST, "name" LIMIT 200`, who.orgId, jobId) : []
  return {
    job: jobId, status: j.status, asked: j.createdAt.toISOString(), changed: j.updatedAt.toISOString(), coworkers: team!.n, steps: steps.length, faults: [...counts.values()].sort((a, b) => b.n - a.n || a.what.localeCompare(b.what) || a.how.localeCompare(b.how)), words: words.trim() || null,
    ...(along.includes('question') ? { question: j.goal } : {}), ...(along.includes('answer') ? { answer: j.answer } : {}), ...(along.includes('steps') ? { done: steps.map((s) => `${s.summary}. ${OUTCOME_WORDS[outcomeOf(s.status)]}.`) } : {}),
    ...(along.includes('files') ? { files: files.map((f) => f.name) } : {}), ...(along.includes('talk') ? { talk: talk.map((m) => ({ from: m.role === 'person' ? 'you' as const : 'coworker' as const, text: m.text })) } : {}),
  }
}
const hashOf = (who: Person, s: Sent): string => sha256Hex(canonicalJson({ v: 1, org: who.orgId, user: who.userId, sent: JSON.parse(JSON.stringify(s)) as unknown }))

export class Problems {
  private readonly now: () => Date
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  /** Exactly what would be sent. Only for a job of one's own. */
  prepare(who: Person, jobId: string, a: { along: readonly Along[]; words: string }): Promise<{ sent: Sent; hash: string } | null> {
    return this.cfg.db.tx(async (q) => { const s = await make(q, who, jobId, a.along, a.words); return s && { sent: s, hash: hashOf(who, s) } })
  }

  send(who: Person, jobId: string, a: { along: readonly Along[]; words: string; hash: string }): Promise<{ ok: true; id: string } | { ok: false; why: ProblemFailure }> {
    return this.cfg.db.tx(async (q) => {
      const no = (why: ProblemFailure): { ok: false; why: ProblemFailure } => ({ ok: false, why })
      await q(`SELECT pg_advisory_xact_lock(7205, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
      const s = await make(q, who, jobId, a.along, a.words)
      if (!s) return no('not-found')
      // The job went on in the meantime: they would send something they have not seen.
      if (hashOf(who, s) !== a.hash) return no('content-changed')
      const text = JSON.stringify(s)
      if (text.length > TOO_LONG) return no('too-long')
      const [n] = await q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerProblem" WHERE "organizationId" = $1 AND "userId" = $2 AND "createdAt" > $3::timestamptz`, who.orgId, who.userId, new Date(this.now().getTime() - 86_400_000).toISOString())
      if (n!.n >= A_DAY) return no('too-many-today')
      const id = randomUUID()
      await q(`INSERT INTO "CoworkerProblem" ("id","organizationId","userId","jobId","sent","createdAt") VALUES ($1,$2,$3,$4,$5::jsonb,$6::timestamptz)`, id, who.orgId, who.userId, jobId, text, this.now().toISOString())
      await appendRecord(q, { orgId: who.orgId, event: 'problem-sent', jobId, actorId: who.userId, summary: `told RIG about a problem; along with it: ${a.along.length > 0 ? ALONG.filter((x) => a.along.includes(x)).map((x) => ALONG_WORDS[x].toLowerCase()).join('; ') : 'only number, times and kinds of faults'}`, contentHash: a.hash }, this.now())
      return { ok: true as const, id }
    })
  }

  mine(who: Person, jobId: string | null = null): Promise<ProblemView[]> {
    return this.cfg.db.tx((q) => q<ProblemView & { createdAt: Date }>(`SELECT "id","jobId","createdAt" AS "at","status","reply","sent" FROM "CoworkerProblem" WHERE "organizationId" = $1 AND "userId" = $2 AND ($3::text IS NULL OR "jobId" = $3) ORDER BY "createdAt" DESC LIMIT 50`, who.orgId, who.userId, jobId))
  }

  /** Only call for someone on RIG's list. Looking at one marks it as seen. */
  forRig(): Promise<RigProblem[]> {
    return this.cfg.db.tx(async (q) => {
      const [t] = await q<{ t: string | null }>(`SELECT to_regclass('"Organization"')::text AS t`)
      const rows = await q<RigProblem>(`SELECT p."id", p."jobId", p."createdAt" AS "at", p."status", p."reply", p."sent", ${t?.t ? `COALESCE((SELECT o."name" FROM "Organization" o WHERE o."id" = p."organizationId"), p."organizationId")` : `p."organizationId"`} AS "firm" FROM "CoworkerProblem" p ORDER BY p."status" = 'closed', p."createdAt" DESC LIMIT 100`)
      await q(`UPDATE "CoworkerProblem" SET "status" = 'seen' WHERE "id" = ANY($1::text[]) AND "status" = 'new'`, rows.map((r) => r.id))
      return rows
    })
  }

  /** RIG's answer. The person hears of it by the bell. */
  answer(id: string, a: { reply: string; close: boolean }): Promise<boolean> {
    return this.cfg.db.tx(async (q) => {
      const [p] = await q<{ organizationId: string; userId: string; jobId: string }>(
        `UPDATE "CoworkerProblem" SET "reply" = NULLIF($2, ''), "status" = $3, "answeredAt" = $4::timestamptz WHERE "id" = $1 AND "status" <> 'closed' RETURNING "organizationId","userId","jobId"`, id, cutText(a.reply.trim(), 2000), a.close ? 'closed' : 'seen', this.now().toISOString())
      if (!p) return false
      if (a.reply.trim() !== '' && (await hasBell(q))) await q(`INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo","createdAt") VALUES ($1,$2,$3,'ADMIN_MESSAGE'::"NotificationType",'RIG answered your problem report',$4,$5,$6::timestamptz AT TIME ZONE 'UTC')`,
        randomUUID(), p.organizationId, p.userId, cutText(a.reply.trim(), 140), `/dashboard/coworkers/admin?part=help&job=${encodeURIComponent(p.jobId)}`, this.now().toISOString())
      return true
    })
  }
}
