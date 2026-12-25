/**
 * After an older copy of the database was put back (S14). A yes that waited in the copy may have been given and carried out
 * since; a mail that was on its way may have arrived; a computer may have been taken off. So nothing goes on by itself: every
 * yes and every link is cancelled, what was on its way is "not sure", every job stands still until its person writes, and what
 * was deleted since is deleted again from the book. One small step at a time; cut off anywhere, the next start goes on.
 */
import { randomUUID } from 'node:crypto'

import { applyAgain } from './restore-again'
import { beatOf, type Book, type FirmPlace, type Place } from './book'
import { lockAutodesk } from './autodesk-sign-in'
import { addMessage } from './chat'
import type { CoworkerDb, Query } from './db'
import { lockAction, lockJob, setStatus } from './gate'
import { endMicrosoft } from './microsoft-signin'
import { dropLink } from './link'
import { appendRecord } from './record'
import { nextWithin } from './standing'
import { hasBell } from './take-away'
import { FINISHED } from './wake'
import { mondayOf } from './week-round'
import { anyRuleSchema, lookSchema, nextLook } from './when'

export interface RestoreConfig {
  db: CoworkerDb
  book: Book
  now?: () => number
  /** Can this step be looked at again later, to see whether it happened? */
  canLook: (tool: string, action: string) => boolean
  forget?: (q: Query, orgId: string, noteId: string, now: Date) => Promise<void>
}
export interface Restored { from: number; seen: string | null; lost: boolean; firms: number; again: number; left: number; unreadable: number }

const NONE: FirmPlace = { cards: 0, unsure: 0, links: 0, jobs: 0, again: 0, left: 0 }
const plus = (p: Place, org: string, add: Partial<FirmPlace>): Place => {
  const had = p.firms[org] ?? NONE
  return { ...p, firms: { ...p.firms, [org]: Object.fromEntries(Object.entries(had).map(([k, n]) => [k, n + (add[k as keyof FirmPlace] ?? 0)])) as unknown as FirmPlace } }
}
const india = (iso: string): string => new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true })
/** Said in the job, to its person. */
export const stillWords = (seen: string | null): string => `Forge was put back to an older copy${seen ? ` from ${india(seen)}` : ''}. What happened after that is not here any more, but it did happen: a mail may be sent, a file may be saved. Please look first. Then write to me, and I go on.`

export class Restorer {
  private readonly now: () => Date
  constructor(private readonly cfg: RestoreConfig) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  /** Until everything is right. Null: there was nothing to put right. */
  async putRight(): Promise<Restored | null> {
    const lines = await this.cfg.db.tx((q) => beatOf(q)).then((b) => (b.restoreAt ? this.cfg.book.gone(b.restorePlace.from) : null))
    if (!lines) return null
    for (;;) {
      const out = await this.cfg.db.tx(async (q): Promise<Restored | 'more' | null> => {
        // This lock comes before every other one, so two workers do it one after the other.
        const b = await beatOf(q, true)
        if (!b.restoreAt) return null
        const p = b.restorePlace
        if (p.stage === 'tell' && p.org === undefined) return this.finish(q, p)
        const next = p.stage === 'stop' ? await this.stopOne(q, p) : p.stage === 'again' ? await this.againOne(q, p, lines.lines, lines.unreadable) : await this.tellOne(q, p, b.restoreAt)
        await q(`UPDATE "CoworkerBeat" SET "restorePlace" = $1::jsonb`, JSON.stringify(next))
        return 'more'
      })
      if (out !== 'more') return out
    }
  }

  private async stopOne(q: Query, p: Place): Promise<Place> {
    const org = p.org ?? (await nextFirm(q, ''))
    if (org === null) return { ...p, stage: 'again', org: undefined, line: 0 }
    const did = (await this.oneCard(q, org)) ?? (await this.someJobs(q, org, p.seen)) ?? (await this.links(q, org)) ?? (await this.others(q, org))
    if (did) return { ...plus(p, org, did), org }
    const next = await nextFirm(q, org)
    return next === null ? { ...plus(p, org, {}), stage: 'again', org: undefined, line: 0 } : { ...plus(p, org, {}), org: next }
  }

  /** Something that waited, was agreed to, or was on its way. The job is locked before the step, as everywhere. */
  private async oneCard(q: Query, org: string): Promise<Partial<FirmPlace> | null> {
    const [open] = await q<{ id: string; jobId: string }>(`SELECT "id","jobId" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "status" IN ('waiting','approved','running') ORDER BY "createdAt","id" LIMIT 1`, org)
    if (!open) return null
    await lockJob(q, org, open.jobId)
    const a = await lockAction(q, org, open.id)
    if (!a) return {}
    const [now, effect] = [this.now(), a.risk === 'C' || a.risk === 'S' || a.risk === 'X']
    // A yes was given: it may have been carried out after the copy was made.
    const to = a.status === 'waiting' ? 'cancelled' : effect ? 'unsure' : a.status === 'approved' ? 'cancelled' : 'failed'
    if (a.status === 'approved' && to === 'unsure') await setStatus(q, a, 'running', null, now)
    await setStatus(q, a, to, 'restored', now)
    if (to === 'unsure' && this.cfg.canLook(a.tool, a.action)) await q(`UPDATE "CoworkerAction" SET "looks" = 0, "lookAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, org, a.id, now.toISOString())
    // Reading is simply done again when the job goes on.
    if (a.risk === 'R') await q(`UPDATE "CoworkerAction" SET "requestKey" = "requestKey" || '#' || "id" WHERE "organizationId" = $1 AND "id" = $2`, org, a.id)
    await appendRecord(q, { orgId: org, event: to, jobId: a.jobId, actionId: a.id, actorId: 'gate', summary: `${a.summary} (an older copy was put back)`, contentHash: a.hash }, now)
    return to === 'unsure' ? { unsure: 1 } : { cards: 1 }
  }

  private async someJobs(q: Query, org: string, seen: string | null): Promise<Partial<FirmPlace> | null> {
    const rows = await q<{ id: string; parentJobId: string | null }>(
      `UPDATE "CoworkerJob" SET "status" = 'paused', "statusReason" = 'restored', "heldForCheck" = NULL, "leaseBy" = NULL, "leaseUntil" = NULL WHERE "organizationId" = $1 AND "id" IN (
         SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND NOT "status" = ANY($2::text[]) AND "status" <> 'paused' ORDER BY "createdAt","id" LIMIT 100 FOR UPDATE) RETURNING "id","parentJobId"`, org, FINISHED)
    if (rows.length === 0) return null
    const tops = rows.filter((r) => !r.parentJobId)
    for (const j of tops) await addMessage(q, org, j.id, 'note', stillWords(seen), null, this.now())
    return { jobs: tops.length }
  }

  private async links(q: Query, org: string): Promise<Partial<FirmPlace> | null> {
    const at = this.now().toISOString()
    const pcs = await q<{ id: string; kind: string; name: string }>(`UPDATE "CoworkerComputer" SET "removedAt" = $2::timestamptz, "session" = NULL WHERE "organizationId" = $1 AND "id" IN (SELECT "id" FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "removedAt" IS NULL LIMIT 50) RETURNING "id","kind","name"`, org, at)
    if (pcs.length === 0) return null
    for (const c of pcs) { await dropLink(q, c.id, this.now()); await appendRecord(q, { orgId: org, event: 'computer-removed', actorId: 'gate', summary: `${c.kind}: ${c.name} (an older copy was put back)` }, this.now()) }
    return { links: pcs.length }
  }

  /** All of it in one go: none of these can be many. Always ends with null, so the next firm comes. */
  private async others(q: Query, org: string): Promise<null> {
    const now = this.now()
    const at = now.toISOString()
    await q(`UPDATE "CoworkerCommand" SET "status" = 'cancelled', "result" = '{"why":"restored"}'::jsonb, "finishedAt" = $2::timestamptz WHERE "organizationId" = $1 AND "status" = 'ready'`, org, at)
    await q(`UPDATE "CoworkerCommand" SET "status" = 'unsure', "result" = '{"why":"restored"}'::jsonb, "finishedAt" = $2::timestamptz WHERE "organizationId" = $1 AND "status" IN ('sent','going')`, org, at)
    for (const t of ['CoworkerPairing', 'CoworkerStepUp', 'CoworkerPasskeySetup'] as const) await q(`DELETE FROM "${t}" WHERE "organizationId" = $1`, org)
    await q(`UPDATE "CoworkerSignIn" SET "status" = 'over', "why" = 'sign-in-too-late', "stateHash" = NULL, "address" = NULL, "verifier" = NULL, "code" = NULL, "busyUntil" = NULL, "changedAt" = $2::timestamptz WHERE "organizationId" = $1 AND "status" IN ('asked','open','back')`, org, at)
    // Whether it was turned off since the copy stands in no book, so it is off until an admin turns it on again.
    const was = await q(`UPDATE "CoworkerAutodeskFirm" SET "on" = false, "byUserId" = 'restore', "changedAt" = $2::timestamptz WHERE "organizationId" = $1 AND "on" RETURNING 1 AS x`, org, at)
    await lockAutodesk(q, org, null)
    // Someone may have signed out since, or signed in with another account. An older key must not come back.
    await endMicrosoft(q, org, null, now, true)
    // An admin may have turned it off since. It stays off until one turns it on again.
    await q(`DELETE FROM "CoworkerMicrosoftFirm" WHERE "organizationId" = $1`, org)
    // A renewal key of Autodesk works once. The one in this copy was used since, so only the person can sign in again.
    await q(`UPDATE "CoworkerAutodeskSignIn" SET "status" = 'over', "why" = CASE WHEN "status" = 'in' THEN 'connect-again' ELSE 'too-late' END, "account" = NULL, "stateHash" = NULL, "verifier" = NULL, "code" = NULL, "access" = NULL, "refresh" = NULL, "busyUntil" = NULL, "changedAt" = $2::timestamptz WHERE "organizationId" = $1 AND "status" IN ('open','back','in')`, org, at)
    if (was.length > 0) await appendRecord(q, { orgId: org, event: 'autodesk-off', actorId: 'gate', summary: 'Autodesk was turned off: an older copy was put back' }, now)
    // It may have started a job already. The person looks and presses.
    await q(`UPDATE "CoworkerCall" SET "state" = 'held', "why" = 'restored', "tryAt" = NULL WHERE "organizationId" = $1 AND "state" = 'waits'`, org)
    await q(`UPDATE "CoworkerRigAccess" SET "endedAt" = $2::timestamptz WHERE "organizationId" = $1 AND "endedAt" IS NULL`, org, at)
    // Turns between the copy and now were taken already, or are over. The next one is the next one from today.
    for (const s of await q<{ id: string; rule: unknown; endsOn: string | null }>(`SELECT "id","rule","endsOn" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "status" = 'on' FOR UPDATE`, org)) {
      const [rule, look] = [anyRuleSchema.safeParse(s.rule), lookSchema.safeParse(s.rule)]
      const next = rule.success ? nextWithin(rule.data, s.endsOn, now) : look.success ? nextLook(look.data, now) : null
      await q(`UPDATE "CoworkerSchedule" SET "nextAt" = $3::timestamptz, "dueAt" = NULL, "retries" = 0, "status" = $4, "statusReason" = CASE WHEN $4 = 'ended' THEN 'restored' ELSE NULL END WHERE "organizationId" = $1 AND "id" = $2`, org, s.id, next?.toISOString() ?? null, next ? 'on' : 'ended')
    }
    // What a watch found since the copy started its job then. So its next look is a first look again and starts nothing. One
    // that only tells keeps what it knew: hearing a thing twice is better than never.
    await q(`UPDATE "CoworkerSchedule" SET "state" = NULL WHERE "organizationId" = $1 AND "watch"->>'then' = 'job'`, org)
    // The same for jobs that start when something new is in Forge: what was there before counts as seen.
    await q(`UPDATE "CoworkerSchedule" SET "freshFrom" = $2::timestamptz WHERE "organizationId" = $1 AND "onlyIf" IS NOT NULL`, org, at)
    // A look that was due since the copy was taken then. A board begins no card before its person says so.
    await q(`UPDATE "CoworkerAgain" SET "status" = 'dropped' WHERE "organizationId" = $1 AND "status" = 'open' AND "at" <= $2::timestamptz`, org, at)
    // A talk that goes on when something comes: only what comes from now on. An email may have woken it already, so that one is asked for again.
    await q(`UPDATE "CoworkerAgain" SET "freshFrom" = $2::timestamptz WHERE "organizationId" = $1 AND "status" = 'open' AND "on" IS NOT NULL AND "on" <> 'mail'`, org, at)
    const waits = await q<{ userId: string }>(`WITH a AS (UPDATE "CoworkerAgain" SET "status" = 'dropped' WHERE "organizationId" = $1 AND "status" = 'open' AND "on" = 'mail' RETURNING "userId") SELECT DISTINCT "userId" FROM a ORDER BY 1`, org)
    if (waits.length > 0 && (await hasBell(q))) for (const w of waits) await ring(q, org, w.userId, 'A talk no longer waits for an email', 'An older copy of Forge was put back. A talk of yours should go on when an email comes, and it may have done so already. Look at it, and ask for it again if you still want it.', now)
    const boards = await q<{ userId: string }>(`WITH b AS (UPDATE "CoworkerBoard" SET "state" = 'paused' WHERE "organizationId" = $1 AND "state" = 'on' RETURNING "userId") SELECT DISTINCT "userId" FROM b ORDER BY 1`, org)
    if (boards.length > 0 && (await hasBell(q))) for (const b of boards) await ring(q, org, b.userId, 'Your work board is paused', 'An older copy of Forge was put back. Some of its cards may be done already. Look at them, then let it go on.', now)
    // The same for emails that start jobs: only those from now on. And an answer to an older note must not go into its job a second time.
    await q(`UPDATE "CoworkerMailStart" SET "since" = GREATEST("since", $2::timestamptz) WHERE "organizationId" = $1`, org, at)
    await q(`DELETE FROM "CoworkerMailNote" WHERE "organizationId" = $1`, org)
    // What changed in a calendar or Drive since the copy started its job then. The next look begins anew.
    await q(`DELETE FROM "CoworkerGoogleLook" WHERE "organizationId" = $1`, org)
    await q(`DELETE FROM "CoworkerGoogleNews" WHERE "organizationId" = $1`, org)
    // What was still open in the copy may be settled long ago: the next look round is next week.
    await q(`UPDATE "CoworkerWeekRound" SET "week" = $2 WHERE "organizationId" = $1`, org, mondayOf(now))
    return null
  }

  private async againOne(q: Query, p: Place, lines: ReadonlyArray<{ no: number; at: string; org: string; kind: string; ref: string }>, unreadable: number): Promise<Place> {
    const i = p.line ?? 0
    const l = lines[i]
    if (!l) return { ...p, stage: 'tell', org: Object.keys(p.firms).sort()[0], line: undefined, unreadable }
    // It stands in the copy too, so it was done before the copy was made. Someone may have come back since.
    const known = await q(`SELECT 1 AS x FROM "CoworkerGone" WHERE "no" = $1::bigint AND "organizationId" = $2 AND "kind" = $3 AND "ref" = $4 AND ("at" AT TIME ZONE 'UTC')::text = $5`, l.no, l.org, l.kind, l.ref, l.at)
    const did = known.length > 0 ? 'nothing' : await applyAgain(q, l, { now: this.now(), forget: this.cfg.forget })
    return { ...(did === 'nothing' ? p : plus(p, l.org, did === 'done' ? { again: 1 } : { left: 1 })), line: i + 1 }
  }

  /** One line in the firm's record, a note to its admins, and one to everybody whose job stands still. */
  private async tellOne(q: Query, p: Place, since: Date): Promise<Place> {
    const org = p.org!
    const [n, now] = [p.firms[org] ?? NONE, this.now()]
    const head = await this.cfg.book.head(org)
    const [last] = await q<{ seq: bigint | null }>(`SELECT max("seq") AS "seq" FROM "CoworkerRecord" WHERE "organizationId" = $1 AND "at" < $2::timestamptz`, org, since.toISOString())
    const short = head && head.seq > Number(last?.seq ?? 0) ? `; the record had reached line ${head.seq} (${head.hash.slice(0, 16)}), in this copy it ends at line ${Number(last?.seq ?? 0)}` : ''
    await appendRecord(q, {
      orgId: org, event: 'restored', actorId: 'gate',
      summary: `an older copy${p.seen ? ` from ${p.seen.slice(0, 16)}Z` : ''} was put back: ${n.cards} open requests cancelled, ${n.unsure} steps not sure, ${n.links} computers taken off, ${n.jobs} jobs stand still, ${n.again} deletions done again${n.left > 0 ? `, ${n.left} could not be done again` : ''}${p.lost ? '; the list of deletions was missing' : ''}${short}`,
    }, now)
    if (await hasBell(q)) {
      const admins = await q<{ id: string }>(`SELECT "id" FROM "User" WHERE "organizationId" = $1 AND "isActive" AND "role"::text IN ('SUPER_ADMIN','ADMIN')`, org)
      const people = await q<{ id: string }>(`SELECT DISTINCT "userId" AS "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "status" = 'paused' AND "statusReason" = 'restored' AND "parentJobId" IS NULL`, org)
      const from = p.seen ? ` from ${india(p.seen)}` : ''
      for (const a of admins) await ring(q, org, a.id, 'An older copy of Forge was put back', `Everything is as it was in the copy${from}. Rules, rights and settings you changed later are gone: look at them once. Computers must be linked again.${p.lost ? ' The list of what was deleted since is missing: talks and notes deleted later may be back.' : ''}`, now)
      for (const u of people) await ring(q, org, u.id, 'Your coworkers stand still', `An older copy of Forge${from} was put back. Look into your sent mail first. Then write to a job, and it goes on.`, now)
    }
    const all = Object.keys(p.firms).sort()
    return { ...p, org: all[all.indexOf(org) + 1] }
  }

  private async finish(q: Query, p: Place): Promise<Restored> {
    await q(`UPDATE "CoworkerBeat" SET "beat" = GREATEST("beat", $1::bigint) + 1, "beatAt" = $2::timestamptz, "restoreAt" = NULL, "restorePlace" = '{}'`, p.upTo ?? 0, this.now().toISOString())
    // A new book begins with what this database still knows.
    if (p.lost) await q(`UPDATE "CoworkerGone" SET "bookedAt" = NULL`)
    const all = Object.values(p.firms)
    return { from: p.from, seen: p.seen, lost: p.lost, firms: all.length, again: all.reduce((a, f) => a + f.again, 0), left: all.reduce((a, f) => a + f.left, 0), unreadable: p.unreadable ?? 0 }
  }
}

async function nextFirm(q: Query, after: string): Promise<string | null> {
  const [f] = await q<{ o: string | null }>(`SELECT min(o) AS o FROM (${['Job', 'Computer', 'Schedule', 'Caller', 'StepUp', 'SignIn', 'Microsoft', 'MicrosoftFirm', 'RigAccess', 'Passkey', 'Record'].map((t) => `SELECT min("organizationId") AS o FROM "Coworker${t}" WHERE "organizationId" > $1`).join(' UNION ALL ')}) x`, after)
  return f?.o ?? null
}
const ring = (q: Query, org: string, userId: string, title: string, body: string, now: Date): Promise<unknown> =>
  q(`INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo","createdAt") VALUES ($1,$2,$3,'ADMIN_MESSAGE'::"NotificationType",$4,$5,'/dashboard/coworkers',$6::timestamptz AT TIME ZONE 'UTC')`, randomUUID(), org, userId, title, body, now.toISOString())
