/**
 * Someone leaves the firm (S13). An admin first reads what will happen, then does it with one press. What is urgent happens
 * at once and in one step: nothing of theirs runs any more, no device of theirs counts, nobody waits for their yes. Taking
 * away what was private follows in small bites, see person-wipe.ts. Doing it a second time only finds what is new.
 */
import { randomUUID } from 'node:crypto'

import { endAutodesk } from './autodesk-sign-in'
import { forgetSignIns } from './browser-signins'
import { canonicalJson, sha256Hex } from './canonical'
import type { CoworkerDb, Query } from './db'
import { lockAction, setStatus } from './gate'
import { anyRule, anyRuleInWords, mayGoOn, offer } from './hand-over'
import { onHold } from './keep'
import { dropLink } from './link'
import { namesFor } from './mates'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { dropLeftFiles } from './schedule-files'
import { endMicrosoft } from './microsoft-signin'
import { endSignIns } from './sign-in'
import { isAdmin, staffOf } from './staff'
import { stopTree } from './stop'
import { FINISHED, wake } from './wake'

export const LEFT_WORDS = 'The person who asked for this no longer works here.'
export type LeaveFailure = 'not-allowed' | 'not-found' | 'yourself' | 'content-changed' | 'no-such-colleague'

/** What will happen. Only numbers and names: the admin does not get to read private things this way. */
export interface LeavePlan {
  name: string
  /** They can still sign in to Forge. Forge's own page for people ends that. */
  stillSignsIn: boolean
  jobs: number; cards: number; /** Cards of colleagues that wait for this person. */ cardsOfOthers: number; seniorFor: number
  computers: string[]; devices: number; callers: string[]
  /** Services that are signed in with this person's own account. They stop until someone signs in again. */
  signedIn: string[]
  /** Tools this person typed a key for. The key still works, and they may know it. */
  knowsKey: string[]
  /** Their Google account is still connected in Forge. */
  google: boolean
  /** Their own sign-in to Microsoft. It ends at once. */
  microsoft: boolean
  /** A colleague can go on with these. */
  repeats: Array<{ id: string; coworker: string; when: string; page: boolean }>
  /** Watches of their own folders and emails, and repeating jobs nobody can read any more. They end. */
  ends: number
  /** Emails from people they listed that start a job. */
  mailStarts: number
  /** Dates they are reminded of, talks a coworker would look at again, and boards of work that go on by themselves. */
  reminders: number; boards: number
  privateNotes: number; ownCoworkers: number
  /** Something of theirs is kept on purpose: private things are only deleted when that ends. */
  held: boolean
  /** What stays, because it is the firm's work. */
  stays: { jobs: number; files: number; sharedNotes: number }
}
export interface LeaveView { userId: string; name: string; at: Date; by: string; status: 'doing' | 'done'; waitsForHold: boolean }

const OPEN_CARD = `"status" IN ('waiting','approved')`

export async function planOf(q: Query, orgId: string, userId: string): Promise<LeavePlan | null> {
  const [u] = await q<{ name: string | null; isActive: boolean }>(`SELECT "name","isActive" FROM "User" WHERE "organizationId" = $1 AND "id" = $2`, orgId, userId)
  if (!u) return null
  const [n] = await q<{ jobs: number; cards: number; others: number; senior: number; devices: number; notes: number; mates: number; keptJobs: number; files: number; shared: number; mails: number; reminders: number; boards: number }>(
    `SELECT (SELECT count(*)::int FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND NOT "status" = ANY($3::text[])) AS "jobs",
       (SELECT count(*)::int FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."id" = a."jobId" WHERE a."organizationId" = $1 AND j."userId" = $2 AND a.${OPEN_CARD}) AS "cards",
       (SELECT count(*)::int FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."id" = a."jobId" WHERE a."organizationId" = $1 AND a."seniorUserId" = $2 AND j."userId" <> $2 AND a.${OPEN_CARD}) AS "others",
       (SELECT count(*)::int FROM "CoworkerRule" WHERE "organizationId" = $1 AND "kind" = 'senior' AND "seniorUserId" = $2 AND "revokedAt" IS NULL) AS "senior",
       (SELECT count(*)::int FROM "CoworkerPasskey" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL) AS "devices",
       (SELECT count(*)::int FROM "CoworkerNote" WHERE "organizationId" = $1 AND "userId" = $2 AND ("scope" = 'me' OR ("status" = 'proposed' AND NOT "passedOn")) AND "status" <> 'old') AS "notes",
       (SELECT count(*)::int FROM "CoworkerMate" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL) AS "mates",
       (SELECT count(*)::int FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL) AS "keptJobs",
       (SELECT count(*)::int FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" IS NOT NULL) AS "files",
       (SELECT count(*)::int FROM "CoworkerNote" WHERE "organizationId" = $1 AND "userId" = $2 AND "scope" <> 'me' AND "status" <> 'old' AND ("status" <> 'proposed' OR "passedOn")) AS "shared",
       (SELECT count(*)::int FROM "CoworkerMailStart" WHERE "organizationId" = $1 AND "userId" = $2) AS "mails",
       (SELECT count(*)::int FROM "CoworkerReminderDate" WHERE "organizationId" = $1 AND "userId" = $2 AND "ringAt" IS NOT NULL) + (SELECT count(*)::int FROM "CoworkerAgain" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" = 'open') AS "reminders",
       (SELECT count(*)::int FROM "CoworkerBoard" WHERE "organizationId" = $1 AND "userId" = $2 AND "state" NOT IN ('done','stopped')) AS "boards"`, orgId, userId, FINISHED)
  const names = async (sql: string): Promise<string[]> => (await q<{ name: string }>(sql, orgId, userId)).map((r) => r.name)
  const nameOf = await namesFor(q, orgId)
  const repeats = await q<{ id: string; coworkerId: string; kind: string; rule: unknown }>(`SELECT "id","coworkerId","kind","rule" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" <> 'ended' ORDER BY "createdAt","id"`, orgId, userId)
  const google = (await q<{ t: string | null }>(`SELECT to_regclass('"GoogleIntegration"')::text AS t`))[0]?.t ? (await q(`SELECT 1 AS x FROM "GoogleIntegration" WHERE "userId" = $1`, userId)).length > 0 : false
  const microsoft = (await q(`SELECT 1 AS x FROM "CoworkerMicrosoft" WHERE "organizationId" = $1 AND "userId" = $2 AND ("refresh" IS NOT NULL OR "ask" IS NOT NULL)`, orgId, userId)).length > 0
  return {
    microsoft, name: u.name ?? 'Someone', stillSignsIn: u.isActive, jobs: n!.jobs, cards: n!.cards, cardsOfOthers: n!.others, seniorFor: n!.senior, devices: n!.devices, google,
    computers: await names(`SELECT "name" FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL ORDER BY "createdAt","id"`),
    callers: await names(`SELECT "name" FROM "CoworkerCaller" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" <> 'ended' ORDER BY "createdAt","id"`),
    signedIn: await names(`SELECT DISTINCT p."name" FROM "CoworkerPlugin" p JOIN "CoworkerSignIn" s ON s."pluginId" = p."id" AND s."organizationId" = $1 WHERE p."organizationId" = $1 AND s."userId" = $2 AND s."status" IN ('asked','open','back','in') ORDER BY 1`),
    knowsKey: await names(`SELECT p."name" FROM "CoworkerPlugin" p WHERE p."organizationId" = $1 AND p."createdBy" = $2 AND p."secret" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "CoworkerSignIn" s WHERE s."pluginId" = p."id" AND s."status" = 'in')
      UNION SELECT m."name" FROM "CoworkerModelKey" k JOIN "CoworkerModel" m ON m."organizationId" = k."organizationId" AND m."id" = k."modelId" WHERE k."organizationId" = $1 AND k."setBy" = $2 ORDER BY 1`),
    repeats: repeats.filter(mayGoOn).map((r) => ({ id: r.id, coworker: nameOf(r.coworkerId), when: anyRuleInWords(anyRule(r.rule)!), page: r.kind === 'page' })), ends: repeats.filter((r) => !mayGoOn(r)).length, mailStarts: n!.mails, reminders: n!.reminders, boards: n!.boards,
    privateNotes: n!.notes, ownCoworkers: n!.mates, held: await onHold(q, orgId, { userId }), stays: { jobs: n!.keptJobs, files: n!.files, sharedNotes: n!.shared },
  }
}
/** What stays may grow while the admin reads; what goes may not. */
const markOf = ({ stays: _stays, stillSignsIn: _in, ...goes }: LeavePlan): string => sha256Hex(canonicalJson(goes))

export class Leavers {
  private readonly now: () => Date
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  /** Everyone in the firm, for the list, and who has left already. */
  list(who: Person): Promise<{ people: Array<{ id: string; name: string; active: boolean }>; left: LeaveView[] } | null> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return null
      const people = await q<{ id: string; name: string | null; active: boolean }>(`SELECT "id","name","isActive" AS "active" FROM "User" WHERE "organizationId" = $1 AND "id" <> $2 ORDER BY "isActive" DESC, "name", "id" LIMIT 1000`, who.orgId, who.userId)
      const left = await q<{ userId: string; name: string | null; at: Date; by: string | null; status: 'doing' | 'done'; stuck: string | null }>(
        `SELECT l."userId", u."name", l."askedAt" AS "at", b."name" AS "by", l."status", l."stuck" FROM "CoworkerLeaving" l LEFT JOIN "User" u ON u."id" = l."userId" AND u."organizationId" = $1 LEFT JOIN "User" b ON b."id" = l."byUserId" AND b."organizationId" = $1
         WHERE l."organizationId" = $1 AND l."kind" = 'person' ORDER BY l."askedAt" DESC, l."id" LIMIT 100`, who.orgId)
      return { people: people.map((p) => ({ ...p, name: p.name ?? 'Someone' })), left: left.map((l) => ({ userId: l.userId, name: l.name ?? 'Someone who left', at: l.at, by: l.by ?? 'Forge', status: l.status, waitsForHold: l.stuck === 'on-hold' })) }
    })
  }

  /** Changes nothing. `seen` goes back with the press, so nothing happens that the admin did not read. */
  plan(who: Person, userId: string): Promise<{ ok: true; plan: LeavePlan; seen: string } | { ok: false; why: LeaveFailure }> {
    return this.cfg.db.tx(async (q) => {
      const no = await mayTakeOut(q, who, userId)
      const plan = no ? null : await planOf(q, who.orgId, userId)
      return plan ? { ok: true as const, plan, seen: markOf(plan) } : { ok: false as const, why: no ?? 'not-found' }
    })
  }

  /** `handTo`: which repeating job is offered to whom. The rest ends. `senior`: who says yes from now on where this person did. */
  leave(who: Person, userId: string, a: { seen: string; handTo?: Readonly<Record<string, string>>; senior?: string | null }): Promise<{ ok: true } | { ok: false; why: LeaveFailure }> {
    return this.cfg.db.tx(async (q) => {
      const no = await mayTakeOut(q, who, userId)
      if (no) return { ok: false as const, why: no }
      const here = staffOf([who.orgId])
      for (const to of new Set([...Object.values(a.handTo ?? {}), ...(a.senior ? [a.senior] : [])])) if (to === userId || !(await here(q, who.orgId, to))) return { ok: false as const, why: 'no-such-colleague' as const }
      await leaverLock(q, who.orgId, userId)
      const plan = await planOf(q, who.orgId, userId)
      if (!plan) return { ok: false as const, why: 'not-found' as const }
      if (markOf(plan) !== a.seen || Object.keys(a.handTo ?? {}).some((id) => !plan.repeats.some((r) => r.id === id))) return { ok: false as const, why: 'content-changed' as const }
      await cutOff(q, who.orgId, userId, { by: who.userId, senior: a.senior ?? who.userId, handTo: a.handTo ?? {}, now: this.now() })
      return { ok: true as const }
    })
  }
}

const leaverLock = (q: Query, orgId: string, userId: string): Promise<unknown> => q(`SELECT pg_advisory_xact_lock(7271, hashtext($1))::text`, `${orgId}\n${userId}`)

/** Only an admin, not oneself, and the head of the firm only by another head. */
async function mayTakeOut(q: Query, who: Person, userId: string): Promise<LeaveFailure | null> {
  if (!(await isAdmin(q, who))) return 'not-allowed'
  if (userId === who.userId) return 'yourself'
  const roles = await q<{ id: string; role: string }>(`SELECT "id","role"::text AS "role" FROM "User" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, [userId, who.userId])
  const of = (id: string): string | undefined => roles.find((r) => r.id === id)?.role
  return of(userId) === undefined ? 'not-found' : of(userId) === 'SUPER_ADMIN' && of(who.userId) !== 'SUPER_ADMIN' ? 'not-allowed' : null
}

/** The urgent part. Also used again after a restore, when nobody is there to press. Jobs are locked before what hangs on them. */
export async function cutOff(q: Query, orgId: string, userId: string, o: { by: string; senior: string | null; handTo: Readonly<Record<string, string>>; now: Date }): Promise<void> {
  const [mine, at] = [[orgId, userId] as const, o.now.toISOString()]
  // Before jobs and record: the worker that is just fetching a key holds these first too (lockAutodesk).
  const autodesk = await endAutodesk(q, orgId, userId, 'signed-out', o.now)
  // Even while their Forge account is still open, nothing of theirs can start again. An admin can lift this, if they come back.
  await q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ($1,'person',$2,$3,$4::timestamptz) ON CONFLICT DO NOTHING`, orgId, userId, o.by, at)

  for (const j of await q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND NOT "status" = ANY($3::text[]) ORDER BY "createdAt","id"`, ...mine, FINISHED)) await stopTree(q, orgId, j.id, { reason: LEFT_WORDS, by: o.by, now: o.now })
  // An "undo" can wait for a yes after its job has ended.
  await dropCards(q, orgId, `j."userId" = $2 AND a."seniorUserId" IS NULL`, userId, 'cancelled', 'person-left', o)
  // A colleague's coworker hears that nobody answered, and asks again: the new senior gets the new card.
  await dropCards(q, orgId, `a."seniorUserId" = $2`, userId, 'expired', 'senior-left', o)

  // A rule that a senior must say yes is never dropped: somebody else gets it.
  if (o.senior) await q(`UPDATE "CoworkerRule" SET "seniorUserId" = $3 WHERE "organizationId" = $1 AND "kind" = 'senior' AND "seniorUserId" = $2 AND "revokedAt" IS NULL`, ...mine, o.senior)
  await q(`UPDATE "CoworkerRule" SET "revokedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "kind" = 'allow' AND "userId" = $2 AND "revokedAt" IS NULL`, ...mine, at)
  await q(`UPDATE "CoworkerAlertTo" SET "userId" = $3, "byUserId" = $3 WHERE "organizationId" = $1 AND "userId" = $2 AND $3::text IS NOT NULL`, ...mine, o.senior)

  const pcs = await q<{ id: string; kind: string; name: string }>(`UPDATE "CoworkerComputer" SET "removedAt" = $3::timestamptz, "session" = NULL WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL RETURNING "id","kind","name"`, ...mine, at)
  for (const c of pcs) { await dropLink(q, c.id, o.now); await appendRecord(q, { orgId, event: 'computer-removed', actorId: o.by, summary: `${c.kind}: ${c.name}` }, o.now) }
  // Not handed over yet: it never will be.
  await q(`UPDATE "CoworkerCommand" SET "status" = 'cancelled', "result" = '{"why":"person-left"}'::jsonb, "finishedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "status" = 'ready'`, ...mine, at)
  const keys = await q(`UPDATE "CoworkerPasskey" SET "removedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL RETURNING "id"`, ...mine, at)
  for (const t of ['CoworkerPasskeySetup', 'CoworkerStepUp', 'CoworkerPairing'] as const) await q(`DELETE FROM "${t}" WHERE "organizationId" = $1 AND "userId" = $2`, ...mine)

  const callers = await q<{ id: string }>(`UPDATE "CoworkerCaller" SET "status" = 'ended', "secret" = 'v1:gone', "changedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "status" <> 'ended' RETURNING "id"`, ...mine, at)
  await q(`UPDATE "CoworkerCall" SET "state" = 'dropped', "why" = 'ended' WHERE "organizationId" = $1 AND "userId" = $2 AND "state" IN ('waits','held')`, ...mine)
  // The browser itself is closed by the worker, a second later (browser-ends.ts).
  await forgetSignIns(q, { orgId, userId })
  const services = await q<{ id: string }>(`SELECT DISTINCT s."pluginId" AS "id" FROM "CoworkerSignIn" s WHERE s."organizationId" = $1 AND s."userId" = $2 AND s."status" IN ('asked','open','back','in')`, ...mine)
  for (const s of services) {
    await endSignIns(q, orgId, s.id, o.now)
    await q(`UPDATE "CoworkerPlugin" SET "secret" = NULL, "status" = CASE WHEN "status" = 'on' THEN 'off' ELSE "status" END, "onWhenGood" = false, "goodAt" = NULL, "changedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, orgId, s.id, at)
  }

  await endMicrosoft(q, orgId, userId, o.now)

  const repeats = await q<{ id: string }>(`SELECT "id" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" <> 'ended' ORDER BY "createdAt","id" FOR UPDATE`, ...mine)
  for (const r of repeats) {
    const to = o.handTo[r.id]
    if (to) await offer(q, orgId, { scheduleId: r.id, toUserId: to, byUserId: o.by }, o.now)
    await q(`UPDATE "CoworkerSchedule" SET "status" = 'ended', "statusReason" = 'person-left', "nextAt" = NULL, "dueAt" = NULL WHERE "organizationId" = $1 AND "id" = $2`, orgId, r.id)
  }
  // What goes on by itself without a repeating job. The rows go with the private things; until then, or while something is kept on purpose, nothing of it moves.
  await q(`UPDATE "CoworkerAgain" SET "status" = 'dropped' WHERE "organizationId" = $1 AND "userId" = $2 AND "status" = 'open'`, ...mine)
  await q(`UPDATE "CoworkerReminderDate" SET "ringAt" = NULL WHERE "organizationId" = $1 AND "userId" = $2 AND "ringAt" IS NOT NULL`, ...mine)
  await q(`UPDATE "CoworkerBoard" SET "state" = 'stopped', "endedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "state" NOT IN ('done','stopped')`, ...mine, at)
  await q(`UPDATE "CoworkerBook" SET "state" = 'stuck', "why" = $3 WHERE "organizationId" = $1 AND "userId" = $2 AND "state" = 'reading'`, ...mine, LEFT_WORDS)
  await q(`UPDATE "CoworkerHandOver" SET "status" = 'over', "job" = NULL, "answeredAt" = $3::timestamptz WHERE "organizationId" = $1 AND "toUserId" = $2 AND "status" = 'offered'`, ...mine, at)
  await dropLeftFiles(q, orgId)

  await q(`INSERT INTO "CoworkerLeaving" ("id","organizationId","kind","userId","byUserId","status","askedAt") VALUES ($1,$2,'person',$3,$4,'doing',$5::timestamptz) ON CONFLICT DO NOTHING`, randomUUID(), orgId, userId, o.by, at)
  // Known by the book at once: a restore a minute later must not bring any of it back.
  await q(`INSERT INTO "CoworkerGone" ("organizationId","kind","ref") VALUES ($1,'person',$2)`, ...mine)
  await appendRecord(q, { orgId, event: 'person-left', actorId: o.by, summary: `someone left: ${pcs.length} computers, ${keys.length} devices, ${callers.length} addresses, ${services.length + autodesk} sign-ins and ${repeats.length} repeating jobs ended` }, o.now)
}

async function dropCards(q: Query, orgId: string, which: string, userId: string, to: 'cancelled' | 'expired', reason: string, o: { by: string; now: Date }): Promise<void> {
  const rows = await q<{ id: string; jobId: string }>(`SELECT a."id", a."jobId" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."id" = a."jobId" AND j."organizationId" = $1 WHERE a."organizationId" = $1 AND ${which} AND a.${OPEN_CARD} ORDER BY j."createdAt", j."id", a."createdAt", a."id"`, orgId, userId)
  await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) ORDER BY "createdAt","id" FOR UPDATE`, orgId, rows.map((r) => r.jobId))
  for (const r of rows) {
    const a = await lockAction(q, orgId, r.id)
    if (!a || !['waiting', 'approved'].includes(a.status)) continue
    await setStatus(q, a, to, reason, o.now)
    await appendRecord(q, { orgId, event: to, jobId: a.jobId, actionId: a.id, actorId: o.by, summary: a.summary, contentHash: a.hash }, o.now)
    if (to === 'expired') await wake(q, orgId, a.jobId, 'needs-a-yes', o.now)
  }
}
