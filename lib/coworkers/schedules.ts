/**
 * Jobs that start by themselves (F14) and drafts before a deadline (F20). They run on the server, so a PC being off
 * changes nothing unless the job needs that PC: then it waits up to a day for it. A turn missed while everything was
 * down is done once, late, not once for each missed time. They ask before sending, exactly like any other job.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { coworkerFor, namesFor } from './mates'
import { isOff } from './off'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { MAX_GOAL, mayWorkOn, OPEN, startJob } from './start'
import { indiaDate, nextTime, ruleInWords, ruleSchema, type Rule } from './when'

const MAX_SCHEDULES = 20
const WAIT_FOR_COMPUTER_MS = 24 * 3_600_000
const TRY_AGAIN_MS = 10 * 60_000
const STOP_AFTER = 5
const ONLINE_MS = 90_000
/** Days before a deadline when a draft is prepared; then once on the day after it. */
const STEPS = [3, 1, 0]
const MAX_DEADLINES = 15

export type ScheduleFailure = 'not-found' | 'empty' | 'no-such-coworker' | 'no-such-model' | 'no-such-project' | 'never-comes' | 'too-many-schedules'
export interface ScheduleInput { kind: 'job' | 'deadlines'; goal: string; coworkerId: string; modelId: string; projectId: string | null; rule: Rule; needsComputer: boolean }
export interface ScheduleView {
  id: string; kind: 'job' | 'deadlines'; goal: string; coworker: string; coworkerId: string; when: string; rule: Rule; status: 'on' | 'paused' | 'ended'; reason: string | null; needsComputer: boolean
  nextAt: Date | null; lastAt: Date | null; lastJob: { id: string; status: string } | null
}
interface Row { id: string; organizationId: string; userId: string; projectId: string | null; kind: 'job' | 'deadlines'; coworkerId: string; modelId: string; goal: string; rule: unknown; needsComputer: boolean; status: ScheduleView['status']; statusReason: string | null; nextAt: Date | null; dueAt: Date | null; lastAt: Date | null }

export class Schedules {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; stillHere?: (q: Query, orgId: string, userId: string) => Promise<boolean>; now?: () => number }) { this.now = cfg.now ?? Date.now }

  async list(who: Person): Promise<ScheduleView[]> {
    const { rows, nameOf } = await this.cfg.db.tx(async (q) => ({ nameOf: await namesFor(q, who.orgId), rows: await q<Row & { jobId: string | null; jobStatus: string | null }>(
      `SELECT s.*, j."id" AS "jobId", j."status" AS "jobStatus" FROM "CoworkerSchedule" s
       LEFT JOIN LATERAL (SELECT "id","status" FROM "CoworkerJob" WHERE "scheduleId" = s."id" AND "organizationId" = $1 ORDER BY "createdAt" DESC LIMIT 1) j ON true
       WHERE s."organizationId" = $1 AND s."userId" = $2 ORDER BY s."createdAt" DESC`, who.orgId, who.userId) }))
    return rows.map((s) => {
      const rule = ruleSchema.parse(s.rule)
      return { id: s.id, kind: s.kind, goal: s.goal, coworker: nameOf(s.coworkerId), coworkerId: s.coworkerId, when: ruleInWords(rule), rule, status: s.status, reason: s.statusReason, needsComputer: s.needsComputer, nextAt: s.status === 'on' ? s.nextAt : null, lastAt: s.lastAt, lastJob: s.jobId ? { id: s.jobId, status: s.jobStatus! } : null }
    })
  }

  async create(who: Person, a: ScheduleInput): Promise<{ ok: true; id: string; nextAt: Date } | { ok: false; why: ScheduleFailure }> {
    const goal = a.kind === 'deadlines' ? 'Prepare reminders before my deadlines' : a.goal.trim()
    if (goal === '' || goal.length > MAX_GOAL) return { ok: false, why: 'empty' }
    const now = new Date(this.now())
    const nextAt = nextTime(a.rule, now)
    if (!nextAt) return { ok: false, why: 'never-comes' }
    return this.cfg.db.tx(async (q) => {
      if (!(await coworkerFor(q, who, a.coworkerId))) return { ok: false as const, why: 'no-such-coworker' as const }
      await q(`SELECT pg_advisory_xact_lock(7209, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
      if ((await q(`SELECT 1 AS x FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') AND "id" = $2 AND "enabled"`, who.orgId, a.modelId)).length === 0) return { ok: false as const, why: 'no-such-model' as const }
      if (a.projectId && !(await mayWorkOn(q, who, a.projectId))) return { ok: false as const, why: 'no-such-project' as const }
      const mine = await q<{ kind: string }>(`SELECT "kind" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" <> 'ended'`, who.orgId, who.userId)
      if (mine.length >= MAX_SCHEDULES || (a.kind === 'deadlines' && mine.some((m) => m.kind === 'deadlines'))) return { ok: false as const, why: 'too-many-schedules' as const }
      const id = randomUUID()
      await q(
        `INSERT INTO "CoworkerSchedule" ("id","organizationId","userId","projectId","kind","coworkerId","modelId","goal","rule","needsComputer","status","nextAt","createdAt")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::boolean,'on',$11::timestamptz,$12::timestamptz)`,
        id, who.orgId, who.userId, a.projectId, a.kind, a.kind === 'deadlines' ? 'w06' : a.coworkerId, a.modelId, goal, JSON.stringify(a.rule), a.needsComputer, nextAt.toISOString(), now.toISOString(),
      )
      await appendRecord(q, { orgId: who.orgId, event: 'schedule-made', jobId: null, actorId: who.userId, summary: `${ruleInWords(a.rule)}: ${goal}` }, now)
      return { ok: true as const, id, nextAt }
    })
  }

  /** Turning it on again starts from now: what was missed while it was off stays missed. */
  async turn(who: Person, id: string, on: boolean, reason: string | null = null): Promise<boolean> {
    return this.cfg.db.tx(async (q) => {
      const [s] = await q<Row>(`SELECT * FROM "CoworkerSchedule" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "status" <> 'ended' FOR UPDATE`, id, who.orgId, who.userId)
      if (!s) return false
      const next = on ? nextTime(ruleSchema.parse(s.rule), new Date(this.now())) : null
      if (on && !next) return false
      await q(`UPDATE "CoworkerSchedule" SET "status" = $2, "statusReason" = $3, "nextAt" = $4::timestamptz, "dueAt" = NULL WHERE "id" = $1`, id, on ? 'on' : 'paused', reason, next?.toISOString() ?? null)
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
      const did = await this.cfg.db.tx((q) => this.one(q))
      if (did === null) break
      if (did) started += 1
    }
    return started
  }

  /** null: nothing is due. */
  private async one(q: Query): Promise<boolean | null> {
    const now = new Date(this.now())
    const [s] = await q<Row>(`SELECT * FROM "CoworkerSchedule" WHERE "status" = 'on' AND "nextAt" <= $1::timestamptz ORDER BY "nextAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED`, now.toISOString())
    if (!s) return null
    const who: Person = { orgId: s.organizationId, userId: s.userId }
    const due = s.dueAt ?? s.nextAt!
    const pause = (why: string) => q(`UPDATE "CoworkerSchedule" SET "status" = 'paused', "statusReason" = $2, "nextAt" = NULL, "dueAt" = NULL WHERE "id" = $1`, s.id, why)
    /** Everything missed until now counts as this one turn. */
    const onward = async (reason: string | null, ran: boolean): Promise<void> => {
      const next = nextTime(ruleSchema.parse(s.rule), now)
      await q(`UPDATE "CoworkerSchedule" SET "status" = $2, "statusReason" = $3, "nextAt" = $4::timestamptz, "dueAt" = NULL, "lastAt" = CASE WHEN $5::boolean THEN $6::timestamptz ELSE "lastAt" END WHERE "id" = $1`, s.id, next ? 'on' : 'ended', reason, next?.toISOString() ?? null, ran, now.toISOString())
    }
    const later = (reason: string) => q(`UPDATE "CoworkerSchedule" SET "statusReason" = $2, "nextAt" = $3::timestamptz, "dueAt" = $4::timestamptz WHERE "id" = $1`, s.id, reason, new Date(now.getTime() + TRY_AGAIN_MS).toISOString(), due.toISOString())
    if (this.cfg.stillHere && !(await this.cfg.stillHere(q, s.organizationId, s.userId))) { await pause('person-left'); return false }
    // Stopped by an admin: this turn is left out, the next one is tried again.
    if (await isOff(q, s.organizationId, s.coworkerId, s.userId)) { await onward('switched-off', false); return false }

    const [last] = await q<{ status: string }>(`SELECT "status" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "scheduleId" = $2 ORDER BY "createdAt" DESC LIMIT 1`, s.organizationId, s.id)
    if (last && OPEN.includes(last.status)) { await onward('last-one-still-open', false); return false }
    if (last?.status === 'failed') {
      const bad = await q<{ status: string }>(`SELECT "status" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "scheduleId" = $2 ORDER BY "createdAt" DESC LIMIT ${STOP_AFTER}`, s.organizationId, s.id)
      if (bad.length === STOP_AFTER && bad.every((b) => b.status === 'failed')) { await pause('failed-many-times'); return false }
    }
    if (s.needsComputer) {
      const on = await q(`SELECT 1 AS x FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL AND "session" IS NOT NULL AND "seenAt" > $3::timestamptz LIMIT 1`, s.organizationId, s.userId, new Date(now.getTime() - ONLINE_MS).toISOString())
      if (on.length === 0) {
        if (now.getTime() - due.getTime() >= WAIT_FOR_COMPUTER_MS) await onward('computer-was-off', false)
        else await later('waiting-for-computer')
        return false
      }
    }
    const goal = s.kind === 'deadlines' ? await deadlineGoal(q, who, s.projectId, now) : s.goal
    if (goal === null) { await onward('nothing-due', false); return false }
    const r = await startJob(q, who, { goal, coworkerId: s.coworkerId, modelId: s.modelId, projectId: s.projectId, turn: { scheduleId: s.id, dueAt: due } }, now)
    if (r.ok) { await onward(null, true); return true }
    if (r.why === 'too-many-jobs') await later('too-many-jobs')
    else await pause(r.why)
    return false
  }
}

/** Tasks of this person that reached a new step. Only ids go in: titles are other people's words. Null when there are none. */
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
  if (fresh.length === 0) return null
  return `These tasks are due soon or late. Today is ${today}. Look each one up in the task list, then write one short, friendly reminder for each person who has something to do, ready for me to check. Do not send anything. Task ids: ${fresh.join(', ')}`
}
