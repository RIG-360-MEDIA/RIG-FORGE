/**
 * Jobs that start by themselves (F14) and drafts before a deadline (F20). They run on the server, so a PC being off
 * changes nothing unless the job needs that PC: then it waits up to a day for it. A turn missed while everything was
 * down is done once, late, not once for each missed time. They ask before sending, exactly like any other job.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { enoughToday, newThings } from './happenings'
import { JOB_FAMILY } from './job-family'
import { coworkerFor, namesFor } from './mates'
import { mayName } from './model-choice'
import { tell } from './notify'
import { connectedFor, missingFor, missingNow, type Missing } from './needs'
import { isOff } from './off'
import type { Person } from './passkeys'
import type { Coworker } from './people'
import { appendRecord, cutText } from './record'
import { begin, nextWithin, quietUntil, type StandingRow } from './standing'
import { notWorking, outcomeOf, type Outcome } from './standing-outcome'
import { extrasOf, keepExtras, neverRead, NO_EXTRAS, settingsFault, settingsInWords, type Extras } from './standing-set'
import { keepWithSchedule } from './schedule-files'
import { MAX_GOAL, mayWorkOn, OPEN, startJob } from './start'
import { tryAgainNote } from './turns'
import { watchSchema, whereOf, WATCH_KINDS, type Watch } from './watches'
import { anyRuleSchema, dayInWords, indiaDate, lookInWords, lookSchema, nextLook, ruleInWords, type LookRule, type Rule } from './when'

const MAX_SCHEDULES = 20
const WAIT_FOR_COMPUTER_MS = 24 * 3_600_000
const TRY_AGAIN_MS = 10 * 60_000
const STOP_AFTER = 5
/** A start that breaks may be a passing fault, so it is tried this many times before the row is set aside. */
const MAX_FAULTS = 3
const ONLINE_MS = 90_000
/** Days before a deadline when a draft is prepared; then once on the day after it. */
const STEPS = [3, 1, 0]
const MAX_DEADLINES = 15

export type ScheduleFailure = 'not-found' | 'empty' | 'too-long' | 'no-such-coworker' | 'no-such-model' | 'no-such-project' | 'never-comes' | 'which-folder' | 'only-its-time' | 'too-many-schedules' | 'files-not-found' | 'too-many-files' | 'too-big'
export interface ScheduleInput { kind: 'job' | 'deadlines'; goal: string; coworkerId: string; /** Empty: the usual one, looked up each time it starts. */ modelId?: string | null; projectId: string | null; rule: Rule; needsComputer: boolean; /** How far it may go, until when, quiet hours. */ extras?: Extras; /** Files of this person that go with every run. */ files?: readonly string[] }
export interface ScheduleView {
  id: string; kind: 'job' | 'deadlines' | Watch['what']; goal: string; coworker: string; coworkerId: string; when: string; rule: Rule | LookRule | null; status: 'on' | 'paused' | 'ended'; reason: string | null; needsComputer: boolean
  extras: Extras; /** The settings, one line each. */ settings: string[]; /** The names of the files that go with every run. */ files: string[]; nextAt: Date | null; lastAt: Date | null; lastJob: { id: string; status: string; outcome: Outcome | null; why: string | null } | null
  /** Only for a watch: what is looked at, and the last things that were new. `line` holds outside text. */
  watch: { what: Watch['what']; where: string; title: string | null; words: string[]; then: Watch['then'] } | null; news: Array<{ at: Date; line: string; jobId: string | null }>
  /** Since when it does not work, and why. */
  brokenSince: Date | null; lastFault: string | null
  /** What it needs and does not have now: "cannot run yet", with what is missing. Empty as soon as it is there. */
  missing: Missing[]
}
interface Row extends StandingRow { toldWaiting: string | null; createdAt: Date; onlyIf: Extras['onlyIf']; freshFrom: Date | null; badRuns: number; retries: number; openParts: unknown; id: string; organizationId: string; userId: string; projectId: string | null; watch: unknown; brokenSince: Date | null; lastFault: string | null; kind: 'job' | 'deadlines' | Watch['what']; coworkerId: string; modelId: string | null; goal: string; rule: unknown; needsComputer: boolean; status: ScheduleView['status']; statusReason: string | null; nextAt: Date | null; dueAt: Date | null; lastAt: Date | null; faults: number }

/** Nothing is made when one of its files cannot go with it. */
class TakenBack extends Error { constructor(readonly why: ScheduleFailure) { super(why) } }
/** The row itself is unreadable. Trying again cannot help. */
class Unreadable extends Error {}
const ruleOf = (s: Row): Rule => { const r = anyRuleSchema.safeParse(s.rule); if (!r.success) throw new Unreadable(); return r.data }

/** A watch may also look every few hours. */
const ruleFor = (s: { kind: string }): typeof lookSchema | typeof anyRuleSchema => ((WATCH_KINDS as readonly string[]).includes(s.kind) ? lookSchema : anyRuleSchema)
const whenInWords = (r: Rule | LookRule): string => (r.every === 'hours' ? lookInWords(r) : ruleInWords(r))

/** One of ten jobs with one of three coworkers: each is looked up once. */
async function lacksOf(q: Query, who: Person, rows: readonly Row[]): Promise<Map<string, Missing[]>> {
  const is = await connectedFor(q, who)
  const by = new Map<string, Coworker | null>()
  for (const id of new Set(rows.map((s) => s.coworkerId))) by.set(id, await coworkerFor(q, who, id))
  return new Map(rows.map((s) => [s.id, s.status === 'ended' ? [] : missingFor(s, by.get(s.coworkerId) ?? null, is)]))
}

export class Schedules {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; stillHere?: (q: Query, orgId: string, userId: string) => Promise<boolean>; now?: () => number; onError?: (part: string, error: unknown) => void }) { this.now = cfg.now ?? Date.now }

  /** Its own clock, for who changes a job through it. */
  time(): number { return this.now() }

  async list(who: Person): Promise<ScheduleView[]> {
    const { rows, nameOf, lacks } = await this.cfg.db.tx(async (q) => { const rows = await q<Row & { jobId: string | null; jobStatus: string | null; jobWhy: string | null; jobOutcome: string | null; fault: string | null; files: string[]; news: Array<{ at: string; line: string; jobId: string | null }> | null }>(
      `SELECT s.*, COALESCE(s."lastFault", s."runFault") AS "fault", j."id" AS "jobId", j."status" AS "jobStatus", j."statusReason" AS "jobWhy", j."outcome" AS "jobOutcome",
         ARRAY(SELECT f."name" FROM "CoworkerScheduleFile" f WHERE f."organizationId" = $1 AND f."scheduleId" = s."id" ORDER BY lower(f."name")) AS "files",
         (SELECT jsonb_agg(jsonb_build_object('at', n."at", 'line', n."line", 'jobId', n."jobId") ORDER BY n."at" DESC) FROM (SELECT * FROM "CoworkerNews" WHERE "scheduleId" = s."id" ORDER BY "at" DESC LIMIT 5) n) AS "news"
       FROM "CoworkerSchedule" s
       LEFT JOIN LATERAL (SELECT "id","status","statusReason","outcome" FROM "CoworkerJob" WHERE "scheduleId" = s."id" AND "organizationId" = $1 ORDER BY "createdAt" DESC LIMIT 1) j ON true
       WHERE s."organizationId" = $1 AND s."userId" = $2 ORDER BY s."createdAt" DESC`, who.orgId, who.userId); return { rows, nameOf: await namesFor(q, who.orgId), lacks: await lacksOf(q, who, rows) } })
    return rows.map((s) => {
      const w = watchSchema.safeParse(s.watch).data ?? null
      const rule = ruleFor(s).safeParse(s.rule).data ?? null // one broken row must not hide the others
      return { id: s.id, kind: s.kind, goal: s.goal, coworker: nameOf(s.coworkerId), coworkerId: s.coworkerId, when: rule ? whenInWords(rule) : 'It is not known when', rule, status: s.status, reason: s.statusReason, needsComputer: s.needsComputer, extras: extrasOf(s), settings: settingsInWords(extrasOf(s)), files: s.files, nextAt: s.status === 'on' ? s.nextAt : null, lastAt: s.lastAt, lastJob: s.jobId ? { id: s.jobId, status: s.jobStatus!, outcome: outcomeOf({ status: s.jobStatus!, statusReason: s.jobWhy, outcome: s.jobOutcome }), why: s.jobWhy } : null,
        watch: w && { what: w.what, where: whereOf(w), title: w.what === 'page' ? w.title || null : null, words: w.what === 'page' ? w.words : [], then: w.then }, news: (s.news ?? []).map((n) => ({ ...n, at: new Date(n.at) })), brokenSince: s.brokenSince, lastFault: s.fault, missing: lacks.get(s.id) ?? [] }
    })
  }

  async create(who: Person, a: ScheduleInput): Promise<{ ok: true; id: string; nextAt: Date; /** It is made, but cannot run yet. */ missing: Missing[] } | { ok: false; why: ScheduleFailure }> {
    const goal = a.kind === 'deadlines' ? 'Prepare reminders before my deadlines' : a.goal.trim()
    if (goal === '') return { ok: false, why: 'empty' }
    if (goal.length > MAX_GOAL) return { ok: false, why: 'too-long' }
    const now = new Date(this.now())
    const extras = a.extras ?? NO_EXTRAS
    const fault = settingsFault(a.kind, a.rule, extras, now)
    const nextAt = nextWithin(a.rule, extras.endsOn, now)
    if (fault || !nextAt) return { ok: false, why: fault ?? 'never-comes' }
    return this.cfg.db.tx(async (q) => {
      if (!(await coworkerFor(q, who, a.coworkerId))) return { ok: false as const, why: 'no-such-coworker' as const }
      await q(`SELECT pg_advisory_xact_lock(7209, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
      if (!(await mayName(q, who, a.modelId))) return { ok: false as const, why: 'no-such-model' as const }
      if (a.projectId && !(await mayWorkOn(q, who, a.projectId))) return { ok: false as const, why: 'no-such-project' as const }
      const mine = await q<{ kind: string }>(`SELECT "kind" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" <> 'ended' AND NOT "kind" = ANY($3::text[])`, who.orgId, who.userId, [...WATCH_KINDS])
      if (mine.length >= MAX_SCHEDULES || (a.kind === 'deadlines' && mine.some((m) => m.kind === 'deadlines'))) return { ok: false as const, why: 'too-many-schedules' as const }
      const id = randomUUID()
      await q(
        `INSERT INTO "CoworkerSchedule" ("id","organizationId","userId","projectId","kind","coworkerId","modelId","goal","rule","needsComputer","status","nextAt","createdAt")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::boolean,'on',$11::timestamptz,$12::timestamptz)`,
        id, who.orgId, who.userId, a.projectId, a.kind, a.kind === 'deadlines' ? 'w06' : a.coworkerId, a.modelId || null, goal, JSON.stringify(a.rule), a.needsComputer, nextAt.toISOString(), now.toISOString(),
      )
      await keepExtras(q, who.orgId, id, extras, now)
      const files = a.files && a.files.length > 0 ? await keepWithSchedule(q, who, id, a.files, now) : null
      if (files && !files.ok) throw new TakenBack(files.why === 'too-many-files' || files.why === 'too-big' ? files.why : 'files-not-found')
      await appendRecord(q, { orgId: who.orgId, event: 'schedule-made', jobId: null, actorId: who.userId, summary: `${ruleInWords(a.rule)}: ${goal}` }, now)
      return { ok: true as const, id, nextAt, missing: await missingNow(q, who, { kind: a.kind, goal, coworkerId: a.coworkerId, needsComputer: a.needsComputer, onlyIf: a.extras?.onlyIf ?? null }) }
    }).catch((e: unknown) => { if (e instanceof TakenBack) return { ok: false as const, why: e.why }; throw e })
  }

  /** Turning it on again starts from now: what was missed while it was off stays missed. */
  async turn(who: Person, id: string, on: boolean, reason: string | null = null): Promise<boolean> {
    return this.cfg.db.tx(async (q) => {
      const [s] = await q<Row>(`SELECT * FROM "CoworkerSchedule" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "status" <> 'ended' FOR UPDATE`, id, who.orgId, who.userId)
      if (!s) return false
      const rule = ruleFor(s).safeParse(s.rule).data
      const next = on && rule ? (rule.every === 'hours' ? nextLook(rule, new Date(this.now())) : nextWithin(rule, s.endsOn, new Date(this.now()))) : null
      if (on && !next) return false
      await q(`UPDATE "CoworkerSchedule" SET "status" = $2, "statusReason" = $3, "nextAt" = $4::timestamptz, "dueAt" = NULL, "faults" = 0, "badRuns" = 0, "retries" = 0, "freshFrom" = CASE WHEN $2 = 'on' THEN $5::timestamptz ELSE "freshFrom" END WHERE "id" = $1`, id, on ? 'on' : 'paused', reason, next?.toISOString() ?? null, new Date(this.now()).toISOString())
      return true
    })
  }

  async remove(who: Person, id: string): Promise<boolean> {
    return this.cfg.db.tx(async (q) => (await q(`DELETE FROM "CoworkerSchedule" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 RETURNING "id"`, id, who.orgId, who.userId)).length === 1)
  }

  /** The worker calls this often. Starts what is due; several workers at once start each turn only once. */
  async startDue(): Promise<number> {
    let started = 0
    for (let n = 0; n < 200; n++) {
      let row: Row | null = null
      try {
        const did = await this.cfg.db.tx((q) => this.one(q, (s) => { row = s }))
        if (did === null) break
        if (did) started += 1
      } catch (error) {
        if (row === null) throw error // not one row's fault: the database itself
        await this.setAside(row, error)
      }
    }
    return started
  }

  /** The row that broke would be the oldest again next time and block every firm. So it waits, or stops and its owner hears it. */
  private async setAside(s: Row, error: unknown): Promise<void> {
    this.cfg.onError?.('a repeating job', error)
    const now = new Date(this.now())
    const stop = error instanceof Unreadable ? 'could-not-be-read' : s.faults + 1 >= MAX_FAULTS ? 'could-not-start' : null
    // Another worker may have met the same row: only the first one changes it.
    const mine = await this.cfg.db.tx((q) => q(
      `UPDATE "CoworkerSchedule" SET "status" = $3, "statusReason" = $4, "faults" = "faults" + 1, "nextAt" = $5::timestamptz, "dueAt" = $6::timestamptz WHERE "id" = $1 AND "status" = 'on' AND "nextAt" = $2::timestamptz RETURNING "id"`,
      s.id, s.nextAt!.toISOString(), stop ? 'paused' : 'on', stop ?? 'trying-again', stop ? null : new Date(now.getTime() + TRY_AGAIN_MS).toISOString(), stop ? null : (s.dueAt ?? s.nextAt!).toISOString(),
    ))
    if (mine.length === 0 || !stop) return
    const goal = cutText(s.goal.replace(/\s+/g, ' '), 140)
    await this.cfg.db.tx(async (q) => {
      await appendRecord(q, { orgId: s.organizationId, event: 'schedule-stopped', jobId: null, actorId: 'forge', summary: `${stop}: ${goal}` }, now)
      await tell(q, { orgId: s.organizationId, userId: s.userId }, { title: 'A repeating job has stopped', body: stop === 'could-not-be-read' ? `Forge can no longer read when "${goal}" should run. Remove it and make it again.` : `Forge tried three times to start "${goal}" and could not. Turn it on again to give it another try.`, link: `/dashboard/coworkers?repeat=${encodeURIComponent(s.id)}`, bad: true }, now)
    }).catch((e: unknown) => this.cfg.onError?.('telling about a repeating job', e)) // it stays set aside
  }

  /** null: nothing is due. `took` hears which row this is before anything can go wrong with it. */
  private async one(q: Query, took: (s: Row) => void): Promise<boolean | null> {
    const now = new Date(this.now())
    const [s] = await q<Row>(`SELECT s.* FROM "CoworkerSchedule" s WHERE s."status" = 'on' AND s."kind" IN ('job','deadlines') AND s."nextAt" <= $1::timestamptz
       AND NOT EXISTS (SELECT 1 FROM "CoworkerSwitch" w WHERE w."organizationId" IN (s."organizationId", '*') AND (w."scope" = 'all' OR (w."scope" = 'coworker' AND w."target" = s."coworkerId"))) ORDER BY s."nextAt", s."id" LIMIT 1 FOR UPDATE OF s SKIP LOCKED`, now.toISOString())
    if (!s) return null
    took(s)
    const who: Person = { orgId: s.organizationId, userId: s.userId }
    const due = s.dueAt ?? s.nextAt!
    const pause = (why: string) => q(`UPDATE "CoworkerSchedule" SET "status" = 'paused', "statusReason" = $2, "nextAt" = NULL, "dueAt" = NULL WHERE "id" = $1`, s.id, why)
    /** Everything missed until now counts as this one turn. */
    const onward = async (reason: string | null, ran: boolean): Promise<void> => {
      const left = s.timesLeft === null ? null : Math.max(0, s.timesLeft - (ran ? 1 : 0))
      const next = left === 0 ? null : nextWithin(ruleOf(s), s.endsOn, now)
      await q(`UPDATE "CoworkerSchedule" SET "status" = $2, "statusReason" = $3, "nextAt" = $4::timestamptz, "dueAt" = NULL, "faults" = 0, "lastAt" = CASE WHEN $5::boolean THEN $6::timestamptz ELSE "lastAt" END, "timesLeft" = $7::int WHERE "id" = $1`, s.id, next ? 'on' : 'ended', next ? reason : left === 0 ? 'done-so-often' : s.endsOn ? 'its-last-day' : reason, next?.toISOString() ?? null, ran, now.toISOString(), left)
    }
    const quiet = quietUntil(s, now)
    const later = (reason: string) => q(`UPDATE "CoworkerSchedule" SET "statusReason" = $2, "nextAt" = $3::timestamptz, "dueAt" = $4::timestamptz, "faults" = 0 WHERE "id" = $1`, s.id, reason, (quiet ?? new Date(now.getTime() + TRY_AGAIN_MS)).toISOString(), due.toISOString())
    if (this.cfg.stillHere && !(await this.cfg.stillHere(q, s.organizationId, s.userId))) { await pause('person-left'); return false }
    // Stopped by an admin: this turn is left out, the next one is tried again.
    if (await isOff(q, s.organizationId, s.coworkerId, s.userId)) { await onward('switched-off', false); return false }

    const [last] = await q<{ id: string; status: string; createdAt: Date }>(`SELECT "id","status","createdAt" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "scheduleId" = $2 ORDER BY "createdAt" DESC LIMIT 1`, s.organizationId, s.id)
    if (last && OPEN.includes(last.status)) {
      await onward('last-one-still-open', false)
      if (await waitsForPerson(q, s.organizationId, last.id)) await leftOut(q, s, last, now)
      return false
    }
    // Looked up without a model: when nothing new stands in Forge, no job is started.
    const things = s.onlyIf ? await newThings(q, who, s, s.onlyIf) : []
    if (s.onlyIf && things.length === 0) { await onward('nothing-new-yet', false); return false }
    if (s.onlyIf && (await enoughToday(q, s.organizationId, s.id, now))) { await onward('enough-for-today', false); return false }
    // Two ways to be of no use: five runs in a row without the work done, or five in which nothing at all worked.
    const useless = (last ? await notWorking(q, s.organizationId, s.id, STOP_AFTER) : null) ?? (s.badRuns >= STOP_AFTER ? 'failed-many-times' as const : null)
    if (useless) {
      await pause(useless)
      await stopped(q, s, useless, now)
      return false
    }
    // While it does not work the person hears of the fault; whether results are read is asked when there are some.
    if (s.badRuns === 0 && (await neverRead(q, s, now))) {
      await pause('results-not-read')
      await tell(q, who, { title: 'Shall this repeating job go on?', body: `Nobody has read the last five results of "${cutText(s.goal.replace(/\s+/g, ' '), 140)}". It is paused. Turn it on again if you still want it.`, link: `/dashboard/coworkers?repeat=${encodeURIComponent(s.id)}` }, now)
      return false
    }
    if (quiet) { await later('quiet-hours'); return false }
    if (s.needsComputer) {
      const on = await q(`SELECT 1 AS x FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL AND "session" IS NOT NULL AND "seenAt" > $3::timestamptz LIMIT 1`, s.organizationId, s.userId, new Date(now.getTime() - ONLINE_MS).toISOString())
      if (on.length === 0) {
        if (now.getTime() - due.getTime() >= WAIT_FOR_COMPUTER_MS) await onward('computer-was-off', false)
        else await later('waiting-for-computer')
        return false
      }
    }
    const goal = s.kind === 'deadlines' ? await deadlineGoal(q, who, s.projectId, now) : `${s.goal}${tryAgainNote(s.openParts)}`.slice(0, MAX_GOAL)
    if (goal === null) { await onward('nothing-due', false); return false }
    const r = await startJob(q, who, { goal, coworkerId: s.coworkerId, modelId: s.modelId, projectId: s.projectId, turn: { scheduleId: s.id, dueAt: due } }, now)
    if (r.ok) { await begin(q, s, r.id, due, now, false, things); await onward(null, true); return true }
    if (r.why === 'too-many-jobs') await later('too-many-jobs')
    else await pause(r.why)
    return false
  }
}

const waitsForPerson = async (q: Query, orgId: string, jobId: string): Promise<boolean> =>
  (await q(`${JOB_FAMILY} SELECT 1 AS x FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" IN (SELECT "id" FROM family) AND j."status" = 'waiting' AND COALESCE(j."statusReason", '') NOT IN ('waiting-for-helper','being-checked') LIMIT 1`, orgId, jobId)).length > 0
/** A turn is left out because a card of the last run is still open. Said once for each such run, in place of its older note. */
async function leftOut(q: Query, s: Row, last: { id: string; createdAt: Date }, now: Date): Promise<void> {
  if (s.toldWaiting === last.id) return
  await q(`UPDATE "CoworkerSchedule" SET "toldWaiting" = $3 WHERE "organizationId" = $1 AND "id" = $2`, s.organizationId, s.id, last.id)
  await tell(q, { orgId: s.organizationId, userId: s.userId }, { title: 'A repeating job is waiting for you', body: `"${cutText(s.goal.replace(/\s+/g, ' '), 140)}" did not run this time: its run of ${dayInWords(last.createdAt)} still waits for your answer. Until you say yes or no, no new run starts.`, link: `/dashboard/coworkers?job=${encodeURIComponent(last.id)}` }, now)
}

/** The same fault rang only once, so its end is told as well. */
async function stopped(q: Query, s: Row, why: 'failed-many-times' | 'stuck-many-times', now: Date): Promise<void> {
  await tell(q, { orgId: s.organizationId, userId: s.userId }, { title: 'A repeating job has stopped', body: `"${cutText(s.goal.replace(/\s+/g, ' '), 140)}" ${why === 'failed-many-times' ? 'did not work' : 'did not get its work done'} five times in a row. Look at its last run, then turn it on again or change it.`, link: `/dashboard/coworkers?repeat=${encodeURIComponent(s.id)}`, bad: true }, now)
}

/** Tasks of this person that reached a new step, and own dates with something to hand over. Only ids go in: titles are other people's words. Null when there are none. */
async function deadlineGoal(q: Query, who: Person, projectId: string | null, now: Date): Promise<string | null> {
  const today = indiaDate(now.getTime())
  const rows = await q<{ id: string; due: string; left: number }>(
    `SELECT t."id", to_char(t."dueDate", 'YYYY-MM-DD') AS due, (t."dueDate"::date - $3::date)::int AS "left" FROM "Task" t JOIN "Project" p ON p."id" = t."projectId" AND p."isActive"
     WHERE t."organizationId" = $1 AND (t."assigneeId" = $2 OR p."leadId" = $2) AND t."isActive" AND t."status"::text <> 'DONE' AND ($4::text IS NULL OR t."projectId" = $4)
       AND t."dueDate"::date BETWEEN $3::date - 30 AND $3::date + ${Math.max(...STEPS)} ORDER BY t."dueDate", t."id" LIMIT 500`,
    who.orgId, who.userId, today, projectId,
  )
  const step = (left: number): string => (left < 0 ? 'late' : String(Math.min(...STEPS.filter((s) => left <= s))))
  const fresh: string[] = []
  for (const t of rows) {
    if (fresh.length >= MAX_DEADLINES) break
    const added = await q(`INSERT INTO "CoworkerDeadlineSeen" ("organizationId","userId","taskId","step","at") VALUES ($1,$2,$3,$4,$5::timestamptz) ON CONFLICT DO NOTHING RETURNING "taskId"`, who.orgId, who.userId, t.id, `${t.due}:${step(t.left)}`, now.toISOString())
    if (added.length > 0) fresh.push(`${t.id} (due ${t.due})`)
  }
  // A date that must be met needs its first text once, not a new one each morning. Where a text lies already, it stays.
  const dates = projectId ? [] : await q<{ id: string; on: string }>(
    `SELECT d."id", d."on" FROM "CoworkerReminderDate" d JOIN "CoworkerReminder" r ON r."id" = d."reminderId" AND r."draft" IS NULL AND r."waitPerson" IS NULL
     WHERE d."organizationId" = $1 AND d."userId" = $2 AND d."state" = 'open' AND d."due" AND d."on"::date BETWEEN $3::date AND $3::date + ${Math.max(...STEPS)} ORDER BY d."on", d."time", d."id" LIMIT ${MAX_DEADLINES}`, who.orgId, who.userId, today)
  const own: string[] = []
  for (const d of dates) {
    const added = await q(`INSERT INTO "CoworkerDeadlineSeen" ("organizationId","userId","taskId","step","at") VALUES ($1,$2,$3,$4,$5::timestamptz) ON CONFLICT DO NOTHING RETURNING "taskId"`, who.orgId, who.userId, d.id, `${d.on}:text`, now.toISOString())
    if (added.length > 0) own.push(`${d.id} (by ${d.on})`)
  }
  if (fresh.length + own.length === 0) return null
  return [
    `Today is ${today}. Do not send anything.`,
    fresh.length > 0 ? `These tasks are due soon or late. Look each one up in the task list, then write one short, friendly reminder for each person who has something to do, ready for me to check. Task ids: ${fresh.join(', ')}` : '',
    own.length > 0 ? `On these dates I must hand something over. Look each one up with standing__reminders, look in my files and projects for what belongs to it, write the first text of it (the email that goes with it, or the list of what must be ready) and put it there with standing__text. Leave a blank where you do not know something, and say in your answer what is still missing. Ids of the dates: ${own.join(', ')}` : '',
  ].filter(Boolean).join('\n\n')
}
