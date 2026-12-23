/**
 * The worker's side of a check. Every check has a small job of its own, so its call goes through the gate or the model
 * door like all other work and stands in the record. A check that was cut off is done again: it only reads.
 */
import { randomUUID } from 'node:crypto'

import type { CheckKind, CheckRow } from './checks'
import type { CoworkerDb, Query } from './db'
import { isAdmin } from './staff'
import type { TicketSubject } from './ticket'
import { CHECKER } from './tools-check'

/** Longer than any check of this kind takes, waiting in line included. After this the one that had it is gone. */
const LOST_MS: Readonly<Record<CheckKind, number>> = { tool: 10 * 60_000, model: 45 * 60_000 }
const MOST_TRIES = 3
const CHECK_STEPS = 10

export interface CheckConfig {
  db: CoworkerDb
  stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>
  /** Carries one check out and says what came of it. It must not throw for a fault of the thing itself. */
  does: Partial<Record<CheckKind, (c: CheckRow, who: TicketSubject) => Promise<unknown>>>
  /** What follows from it, stored in the same step as the result, so it happens once or not at all. */
  after?: (q: Query, c: CheckRow, result: unknown, now: Date) => Promise<void>
  now?: () => number
}

export class CheckRunner {
  private readonly now: () => number
  constructor(private readonly cfg: CheckConfig) { this.now = cfg.now ?? Date.now }

  /** One wish, if there is one. True when there was. */
  async runOne(kind: CheckKind): Promise<boolean> {
    const does = this.cfg.does[kind]
    const c = does ? await this.cfg.db.tx((q) => this.claim(q, kind)) : null
    if (!c || !does) return false
    const may = await this.cfg.db.tx(async (q) => (await this.cfg.stillHere(q, c.organizationId, c.userId)) && (await isAdmin(q, { orgId: c.organizationId, userId: c.userId })))
    if (!may) return this.end(c, null, { ok: false, why: 'not-allowed' })
    if (c.tries > MOST_TRIES) return this.end(c, null, { ok: false, why: 'check-failed' })
    const who = await this.cfg.db.tx((q) => this.job(q, c))
    let result: unknown
    try {
      result = await does(c, who)
    } catch (e) {
      // Something of ours broke. The wish stays open for another try, and the fault goes to the log.
      await this.again(c, who.jobId)
      throw e
    }
    return this.end(c, who.jobId, result)
  }

  private async claim(q: Query, kind: CheckKind): Promise<CheckRow | null> {
    const now = new Date(this.now())
    const [c] = await q<CheckRow>(
      `UPDATE "CoworkerCheck" SET "status" = 'running', "startedAt" = $2::timestamptz, "tries" = "tries" + 1 WHERE "id" = (
         SELECT "id" FROM "CoworkerCheck" WHERE "kind" = $1 AND ("status" = 'asked' OR ("status" = 'running' AND "startedAt" <= $3::timestamptz)) ORDER BY "askedAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
      kind, now.toISOString(), new Date(now.getTime() - LOST_MS[kind]).toISOString())
    return c ?? null
  }

  /** Never "queued" or "working", so no runner takes it up. */
  private async job(q: Query, c: CheckRow): Promise<TicketSubject> {
    const now = new Date(this.now())
    // What an earlier try left open is over.
    await q(`UPDATE "CoworkerJob" SET "status" = 'failed', "updatedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "checkId" = $2 AND "status" = 'planning'`, c.organizationId, c.id, now.toISOString())
    const id = randomUUID()
    await q(
      `INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","modelId","createdAt","updatedAt","deadlineAt","maxSteps","checkId") VALUES ($1,$2,$3,$4,$5,'planning',$6,$7::timestamptz,$7::timestamptz,$8::timestamptz,$9::int,$10)`,
      id, c.organizationId, c.userId, CHECKER, c.kind === 'model' ? 'Check of a model' : 'Test of a connection', c.kind === 'model' ? c.target : null, now.toISOString(), new Date(now.getTime() + LOST_MS[c.kind]).toISOString(), CHECK_STEPS, c.id)
    return { orgId: c.organizationId, userId: c.userId, projectId: null, coworkerId: CHECKER, jobId: id }
  }

  private async again(c: CheckRow, jobId: string): Promise<void> {
    await this.cfg.db.tx(async (q) => {
      await q(`UPDATE "CoworkerJob" SET "status" = 'failed', "updatedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'planning'`, c.organizationId, jobId, new Date(this.now()).toISOString())
      await q(`UPDATE "CoworkerCheck" SET "status" = 'asked' WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'running' AND "tries" = $3::int`, c.organizationId, c.id, c.tries)
    })
  }

  private async end(c: CheckRow, jobId: string | null, result: unknown): Promise<true> {
    const at = new Date(this.now())
    const now = at.toISOString()
    await this.cfg.db.tx(async (q) => {
      const mine = await q(`UPDATE "CoworkerCheck" SET "status" = 'done', "result" = $3::jsonb, "doneAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'running' AND "tries" = $5::int RETURNING "id"`, c.organizationId, c.id, JSON.stringify(result), now, c.tries)
      if (mine.length === 1) await this.cfg.after?.(q, c, result, at)
      if (jobId) await q(`UPDATE "CoworkerJob" SET "status" = 'done', "updatedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'planning'`, c.organizationId, jobId, now)
    })
    return true
  }
}
