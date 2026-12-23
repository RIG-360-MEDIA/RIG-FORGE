/**
 * "When the Sector 62 tender comes up, tell me the deposit is not paid" (OC1). Matched by code, in three ways of
 * writing, when a job starts and at each message, once in a job. It only adds a line; it allows nothing.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { dayOf } from './memory-dates'
import { heard, subjectOf } from './memory-pick'
import { tidy } from './memory-letters'
import { holdsSecret, memoryOn } from './notes'
import type { Person } from './passkeys'

export interface Reminder { id: string; projectId: string | null; phrases: string[]; say: string; until: string | null; left: number | null; status: 'proposed' | 'on' | 'paused'; fromOutside: boolean; told: number; lastAt: Date | null }
export interface NewReminder { phrases: readonly string[]; say: string; until?: string | null; times?: number | null; projectId?: string | null }
export type ReminderResult = { ok: true; id: string; status: 'on' | 'proposed' } | { ok: false; why: 'empty' | 'holds-a-secret' | 'too-many-notes' | 'memory-is-off' | 'not-found' | 'already-over' }
interface ReminderDb extends Omit<Reminder, 'until'> { until: Date | null }

const MOST = 100
const MOST_AT_ONCE = 3

export class Reminders {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  async list(who: Person): Promise<Reminder[]> {
    const rows = await this.cfg.db.tx((q) => q<ReminderDb>(`SELECT * FROM "CoworkerReminder" WHERE "organizationId" = $1 AND "userId" = $2 ORDER BY ("status" = 'proposed') DESC, "createdAt" DESC, "id"`, who.orgId, who.userId))
    return rows.map((r) => ({ id: r.id, projectId: r.projectId, phrases: r.phrases, say: r.say, until: r.until && dayOf(r.until), left: r.left, status: r.status, fromOutside: r.fromOutside, told: r.told, lastAt: r.lastAt }))
  }

  /** Typed by the person on the page. */
  write(who: Person, a: NewReminder): Promise<ReminderResult> { return this.cfg.db.tx((q) => this.put(q, who, a, { status: 'on', fromOutside: false, jobId: null })) }

  /** Asked for in a talk. After outside text was read, it waits for the person's yes. */
  fromCoworker(who: Person & { jobId: string }, a: NewReminder): Promise<ReminderResult> {
    return this.cfg.db.tx(async (q): Promise<ReminderResult> => {
      if (!(await memoryOn(q, who))) return { ok: false, why: 'memory-is-off' }
      const [job] = await q<{ outside: boolean }>(`SELECT "sawOutsideText" AS outside FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3`, who.orgId, who.jobId, who.userId)
      const outside = job?.outside ?? true
      return this.put(q, who, a, { status: outside ? 'proposed' : 'on', fromOutside: outside, jobId: who.jobId })
    })
  }

  private async put(q: Query, who: Person, a: NewReminder, o: { status: 'on' | 'proposed'; fromOutside: boolean; jobId: string | null }): Promise<ReminderResult> {
    const phrases = [...new Set(a.phrases.map((p) => tidy(p).replace(/\s+/g, ' ')).filter((p) => p.length <= 120 && subjectOf(p).length > 0))].slice(0, 5)
    const say = tidy(a.say).replace(/\s+/g, ' ')
    if (phrases.length === 0 || say === '' || say.length > 500) return { ok: false, why: 'empty' }
    if (holdsSecret(`${say}\n${phrases.join('\n')}`)) return { ok: false, why: 'holds-a-secret' }
    if (a.until && (!/^\d{4}-\d\d-\d\d$/.test(a.until) || Number.isNaN(Date.parse(a.until)) || a.until < dayOf(new Date(this.now())))) return { ok: false, why: 'already-over' }
    if (a.projectId && (await q(`SELECT 1 AS x FROM "Project" WHERE "id" = $1 AND "organizationId" = $2`, a.projectId, who.orgId)).length === 0) return { ok: false, why: 'not-found' }
    await q(`SELECT pg_advisory_xact_lock(7209, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
    const [n] = await q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerReminder" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)
    if (Number(n!.n) >= MOST) return { ok: false, why: 'too-many-notes' }
    const id = randomUUID()
    await q(
      `INSERT INTO "CoworkerReminder" ("id","organizationId","userId","projectId","phrases","say","until","left","status","fromOutside","jobId","createdAt") VALUES ($1,$2,$3,$4,$5::text[],$6,$7::date,$8::int,$9,$10::boolean,$11,$12::timestamptz)`,
      id, who.orgId, who.userId, a.projectId ?? null, phrases, say, a.until ?? null, a.times ? Math.min(Math.max(Math.trunc(a.times), 1), 1000) : null, o.status, o.fromOutside, o.jobId, new Date(this.now()).toISOString())
    return { ok: true, id, status: o.status }
  }

  /** Yes or no to one a coworker suggested, as the person saw it. */
  answer(who: Person, id: string, yes: boolean, seen: string): Promise<boolean> {
    return this.change(yes ? `UPDATE "CoworkerReminder" SET "status" = 'on' WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "status" = 'proposed' AND "say" = $4 RETURNING "id"`
      : `DELETE FROM "CoworkerReminder" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "status" = 'proposed' AND $4::text IS NOT NULL RETURNING "id"`, who, id, seen)
  }
  pause(who: Person, id: string, paused: boolean): Promise<boolean> {
    return this.change(`UPDATE "CoworkerReminder" SET "status" = $4 WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "status" <> 'proposed' RETURNING "id"`, who, id, paused ? 'paused' : 'on')
  }
  remove(who: Person, id: string): Promise<boolean> {
    return this.change(`DELETE FROM "CoworkerReminder" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND $4::text IS NOT NULL RETURNING "id"`, who, id, '')
  }
  private async change(sql: string, who: Person, id: string, value: string): Promise<boolean> { return (await this.cfg.db.tx((q) => q(sql, who.orgId, who.userId, id, value))).length === 1 }
}

/** What the person asked to be told when this comes up. Counts each one down, once in a job. */
export async function remindersFor(q: Query, who: Person, job: { id: string; projectId: string | null }, text: string, now: Date): Promise<{ lines: string[]; outside: boolean }> {
  const rows = await q<ReminderDb>(
    `SELECT r.* FROM "CoworkerReminder" r WHERE r."organizationId" = $1 AND r."userId" = $2 AND r."status" = 'on' AND (r."until" IS NULL OR r."until" >= $3::date) AND (r."left" IS NULL OR r."left" > 0) AND (r."projectId" IS NULL OR r."projectId" = $4)
       AND NOT EXISTS (SELECT 1 FROM "CoworkerReminderTold" t WHERE t."reminderId" = r."id" AND t."jobId" = $5) ORDER BY r."createdAt", r."id" FOR UPDATE OF r`, who.orgId, who.userId, dayOf(now), job.projectId, job.id)
  const due = rows.filter((r) => heard(r.phrases, text) !== null).slice(0, MOST_AT_ONCE)
  for (const r of due) {
    await q(`INSERT INTO "CoworkerReminderTold" ("organizationId","reminderId","jobId","at") VALUES ($1,$2,$3,$4::timestamptz) ON CONFLICT DO NOTHING`, who.orgId, r.id, job.id, now.toISOString())
    await q(`UPDATE "CoworkerReminder" SET "told" = "told" + 1, "left" = "left" - 1, "lastAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, r.id, now.toISOString())
  }
  return { lines: due.map((r) => `- ${r.say}`), outside: due.some((r) => r.fromOutside) }
}
