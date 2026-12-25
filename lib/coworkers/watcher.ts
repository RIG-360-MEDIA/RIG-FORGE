/**
 * Looks at what people asked to be told about, each at its own time (T05). A look is taken for ten minutes, made outside
 * the database, and stored in one go with its news: after a crash the same look is made again, against the same old
 * state, so nothing is told twice and nothing is lost. Not being able to look is never "nothing new".
 */
import type { CoworkerDb, Query } from './db'
import { LooksDifferent, lookAt, type Eyes, type Look } from './look-at'
import { tell } from './notify'
import { appendRecord } from './record'
import { isClosed } from './rights'
import { ComeBack } from './site-manners'
import { NotDoneError } from './tools'
import { announce, nameOf, READS, watchSchema, WATCH_KINDS, whereOf, type Watch, type WatchRow } from './watches'
import { lookSchema, nextLook, type LookRule } from './when'
import { sinceDay, whyNot } from './why-not'

const LEASE_MS = 10 * 60_000
const LOOK_MS = 9 * 60_000
const AT_ONCE = 4
const MINUTE = 60_000
/** After this many looks in a row that did not work, the person hears it once. */
const TELL_AFTER = 3
/** A passing fault is tried again soon; then the watch goes on at its own times. */
const AGAIN_MS = [30 * MINUTE, 60 * MINUTE]
const GIVE_UP_MS = 30 * 86_400_000
/** Trying again soon would not help, or would not be polite. */
const NOT_SOON = /^(?:page-refused-us|page-says-robot-check|page-says-sign-in|not-a-text-page|page-too-large|folder-too-full|google-)/
/** A PC that is off, locked or in use by its person is an ordinary evening, not a fault. */
const PC_RESTS = new Set(['computer-not-connected', 'pc-is-locked', 'windows-asks-something', 'paused-by-person'])
/** These will not change by waiting: the watch stops. */
const NEVER = new Set(['site-does-not-allow-it', 'page-not-allowed', 'inside-address'])

interface Row extends WatchRow { rule: unknown; watch: unknown; state: unknown; nextAt: Date; dueAt: Date | null; faults: number; brokenSince: Date | null; lastFault: string | null }
interface Taken { row: Row; watch: Watch; rule: LookRule; until: Date; due: Date }

export interface WatcherConfig {
  db: CoworkerDb
  eyes: Omit<Eyes, 'now'>
  stillHere?: (q: Query, orgId: string, userId: string) => Promise<boolean>
  now?: () => number
  onError?: (part: string, error: unknown) => void
}

export class Watcher {
  private readonly now: () => number
  private readonly stopper = new AbortController()
  private busy = false
  constructor(private readonly cfg: WatcherConfig) { this.now = cfg.now ?? Date.now }

  /** Called often. Begins a round if none is going on, and does not keep the caller waiting: a site may be slow. */
  kick(): void {
    if (this.busy || this.stopper.signal.aborted) return
    this.busy = true
    void this.lookDue().catch((e: unknown) => this.cfg.onError?.('watching', e)).finally(() => { this.busy = false })
  }
  stop(): void { this.stopper.abort() }

  /** Everything that is due now. Gives the number of looks. */
  async lookDue(most = 500): Promise<number> {
    let looks = 0
    const lane = async (): Promise<void> => {
      while (looks < most && !this.stopper.signal.aborted) {
        const t = await this.take()
        if (t === null) return
        if (t === 'not-now') continue
        looks += 1
        // One broken row must not stop the others. Its ten minutes pass, then it is tried again.
        await this.one(t).catch((e: unknown) => this.cfg.onError?.('a watch', e))
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, lane))
    return looks
  }

  private async take(): Promise<Taken | 'not-now' | null> {
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const [s] = await q<Row>(`SELECT * FROM "CoworkerSchedule" WHERE "status" = 'on' AND "kind" = ANY($2::text[]) AND "nextAt" <= $1::timestamptz ORDER BY "nextAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED`, now.toISOString(), [...WATCH_KINDS])
      if (!s) return null
      const [watch, rule] = [watchSchema.safeParse(s.watch), lookSchema.safeParse(s.rule)]
      if (!watch.success || !rule.success) {
        await this.halt(q, s, 'could-not-be-read', now, 'Forge can no longer read what this watch should look at. Remove it and make it again.')
        return 'not-now'
      }
      if (this.cfg.stillHere && !(await this.cfg.stillHere(q, s.organizationId, s.userId))) { await this.halt(q, s, 'person-left', now, null); return 'not-now' }
      const due = s.dueAt ?? s.nextAt
      const until = new Date(now.getTime() + LEASE_MS)
      const reads = ['watch', READS[watch.data.what]]
      // An admin may also have closed it for this person since the watch was made.
      const closed = await isClosed(q, s, 'watch') || await isClosed(q, s, READS[watch.data.what])
      const off = closed || (await q(`SELECT 1 AS x FROM "CoworkerSwitch" WHERE "organizationId" IN ($1, '*') AND ("scope" = 'all' OR ("scope" = 'tool' AND "target" = ANY($2::text[])) OR ("scope" = 'coworker' AND "target" = $3) OR ("scope" = 'person' AND "target" = $4)) LIMIT 1`,
        s.organizationId, reads, s.coworkerId, s.userId)).length > 0
      await q(`UPDATE "CoworkerSchedule" SET "nextAt" = $2::timestamptz, "dueAt" = $3::timestamptz, "statusReason" = CASE WHEN $4::boolean THEN 'switched-off' ELSE "statusReason" END WHERE "id" = $1`, s.id, until.toISOString(), due.toISOString(), off)
      return off ? 'not-now' : { row: s, watch: watch.data, rule: rule.data, until, due }
    })
  }

  private async one(t: Taken): Promise<void> {
    const who = { orgId: t.row.organizationId, userId: t.row.userId }
    let look: Look
    try {
      look = await lookAt({ ...this.cfg.eyes, now: this.now }, who, t.watch, t.row.state, AbortSignal.any([this.stopper.signal, AbortSignal.timeout(LOOK_MS)]))
    } catch (e) {
      if (this.stopper.signal.aborted) return // we are closing down: this look is made again
      if (e instanceof ComeBack) return void (await this.wait(t, e.at, null))
      const why = e instanceof NotDoneError ? e.message : 'something-went-wrong'
      if (why === 'something-went-wrong') this.cfg.onError?.('a watch', e)
      if (PC_RESTS.has(why)) return void (await this.wait(t, new Date(this.now() + LEASE_MS), 'waiting-for-computer'))
      return this.fault(t, why, e instanceof LooksDifferent ? e.state : null)
    }
    await this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const [s] = await q<{ id: string }>(
        `UPDATE "CoworkerSchedule" SET "state" = $3::jsonb, "nextAt" = $4::timestamptz, "dueAt" = NULL, "faults" = 0, "brokenSince" = NULL, "lastFault" = NULL, "statusReason" = NULL, "lastAt" = $5::timestamptz WHERE ${MINE} RETURNING "id"`,
        t.row.id, t.until.toISOString(), JSON.stringify(look.state), nextLook(t.rule, now).toISOString(), now.toISOString(),
      )
      if (!s) return // paused, removed, or taken by another worker meanwhile
      const { row } = t
      if (row.faults >= TELL_AFTER && row.brokenSince) {
        await tell(q, who, { title: `Forge can look at ${nameOf(t.watch)} again`, body: `It could not from ${sinceDay(row.brokenSince)} until today. ${look.found ? 'There is something new: see the other note.' : 'What is there now is the same as before.'}`, link: linkOf(row.id) }, now)
      }
      if (look.found) await announce(q, row, t.watch, look.found, t.due, now)
    })
  }

  /** Later, and nothing is wrong. The turn stays open. */
  private async wait(t: Taken, at: Date, reason: string | null): Promise<void> {
    await this.cfg.db.tx((q) => q(`UPDATE "CoworkerSchedule" SET "nextAt" = $3::timestamptz, "statusReason" = $4 WHERE ${MINE}`, t.row.id, t.until.toISOString(), at.toISOString(), reason))
  }

  private async fault(t: Taken, why: string, asItIsNow: unknown): Promise<void> {
    await this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const [s] = await q<Row>(`SELECT * FROM "CoworkerSchedule" WHERE ${MINE} FOR UPDATE`, t.row.id, t.until.toISOString())
      if (!s) return
      const [n, since, usual] = [s.faults + 1, s.brokenSince ?? now, nextLook(t.rule, now)]
      const who = { orgId: s.organizationId, userId: s.userId }
      if (NEVER.has(why) || now.getTime() - since.getTime() > GIVE_UP_MS) {
        return this.halt(q, s, why, now, `Forge stopped looking at ${nameOf(t.watch)}: ${whyNot(why)}. ${s.brokenSince ? `It could not look since ${sinceDay(since)}.` : ''}`.trim())
      }
      // It stays different: from now on this is what is watched, and the person looks once by themselves.
      const anew = asItIsNow !== null && n >= TELL_AFTER
      const soon = n <= AGAIN_MS.length && !NOT_SOON.test(why) ? new Date(now.getTime() + AGAIN_MS[n - 1]!) : null
      await q(
        `UPDATE "CoworkerSchedule" SET "faults" = $2::int, "brokenSince" = $3::timestamptz, "lastFault" = $4, "statusReason" = $5, "nextAt" = $6::timestamptz, "dueAt" = NULL, "state" = COALESCE($7::jsonb, "state") WHERE "id" = $1`,
        s.id, anew ? 0 : n, anew ? null : since.toISOString(), anew ? null : why, anew ? null : 'could-not-look', (soon && soon < usual ? soon : usual).toISOString(), anew ? JSON.stringify(asItIsNow) : null,
      )
      if (n !== TELL_AFTER) return
      await tell(q, who, anew
        ? { title: `${upper(nameOf(t.watch))} looks quite different now`, body: `Forge cannot tell what is new on it. Please look at it once yourself: ${whereOf(t.watch)}. From now on Forge watches it as it is today.`, link: linkOf(s.id), bad: true }
        : { title: `Forge could not look at ${nameOf(t.watch)}`, body: `Forge could not look since ${sinceDay(since)}: ${whyNot(why)}. So it does not know whether there is anything new. It keeps trying.`, link: linkOf(s.id), bad: true }, now)
    })
  }

  private async halt(q: Query, s: Row, why: string, now: Date, say: string | null): Promise<void> {
    await q(`UPDATE "CoworkerSchedule" SET "status" = 'paused', "statusReason" = $2, "nextAt" = NULL, "dueAt" = NULL WHERE "id" = $1`, s.id, why)
    await appendRecord(q, { orgId: s.organizationId, event: 'watch-stopped', jobId: null, actorId: 'forge', summary: why }, now)
    if (say) await tell(q, { orgId: s.organizationId, userId: s.userId }, { title: 'A watch has stopped', body: say, link: linkOf(s.id), bad: true }, now)
  }
}

/** Only while this look is still ours. */
const MINE = `"id" = $1 AND "status" = 'on' AND "nextAt" = $2::timestamptz`
const linkOf = (id: string): string => `/dashboard/coworkers?repeat=${encodeURIComponent(id)}`
const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
