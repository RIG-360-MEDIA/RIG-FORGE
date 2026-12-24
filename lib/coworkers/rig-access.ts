/**
 * RIG may look into one job, for some hours, when an admin of the firm lets it (C2). RIG then sees what kind of thing was
 * done, when, and how it ended. Of the admin's own job it sees all; of a colleague's no word and no name. The person whose job it is is told. It ends by its time alone,
 * and every look is a line in the firm's record.
 */
import { randomUUID } from 'node:crypto'

import { addMessage } from './chat'
import type { CoworkerDb, Query } from './db'
import { jobReport, type JobReport, type ReportLine } from './job-report'
import type { Person } from './passkeys'
import { COWORKERS } from './people'
import { appendRecord } from './record'
import { isAdmin } from './staff'
import { hasBell, jobLink } from './take-away'
import { isOurName } from './visible'

export const MOST_HOURS = 72
const A_FIRM = 20
const HOUR = 3_600_000
export type AccessFailure = 'not-allowed' | 'not-found' | 'bad-time' | 'say-why' | 'already-open' | 'too-many'
export interface AccessView { id: string; jobId: string; why: string; by: string; at: Date; until: Date; open: boolean; looks: number; lastLook: Date | null }
/** What RIG gets to see in its list: no reason, because that is written by the firm. */
export interface RigAccessLine { id: string; orgId: string; until: Date; looks: number }

const clock = (d: Date): string => d.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true })

const FIXED = ['Look something up', 'Make something in the job']
/** An admin of the firm may read names of people, projects, own coworkers and added tools. RIG was told of none of them. */
export function withoutNames(r: JobReport): JobReport {
  const coworker = (name: string): string => (COWORKERS.some((c) => c.name === name) ? name : 'A coworker of their own')
  const some = (x: ReportLine['yes']): ReportLine['yes'] => x && { by: 'Someone', at: x.at }
  const lines = (all: readonly ReportLine[]): ReportLine[] => all.map((l) => ({ ...l, coworker: coworker(l.coworker), what: isOurName(l.what) || FIXED.includes(l.what) ? l.what : 'A step of an added tool', yes: some(l.yes), no: some(l.no) }))
  return {
    ...r, person: 'Someone', coworker: coworker(r.coworker), project: null, cost: { all: r.cost.all, models: [] },
    agreed: lines(r.agreed), sent: lines(r.sent), done: lines(r.done), blocked: lines(r.blocked), unsure: lines(r.unsure), open: lines(r.open), read: lines(r.read),
  }
}

export class RigAccess {
  private readonly now: () => Date
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  give(who: Person, a: { jobId: string; hours: number; why: string }): Promise<{ ok: true; id: string; until: Date } | { ok: false; why: AccessFailure }> {
    return this.cfg.db.tx(async (q) => {
      const no = (why: AccessFailure): { ok: false; why: AccessFailure } => ({ ok: false, why })
      if (!(await isAdmin(q, who))) return no('not-allowed')
      if (!Number.isInteger(a.hours) || a.hours < 1 || a.hours > MOST_HOURS) return no('bad-time')
      const why = a.why.trim()
      if (why === '' || why.length > 300) return no('say-why')
      const [j] = await q<{ userId: string }>(`SELECT "userId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "parentJobId" IS NULL AND "checkId" IS NULL FOR UPDATE`, who.orgId, a.jobId)
      if (!j) return no('not-found')
      const [now, until] = [this.now(), new Date(this.now().getTime() + a.hours * HOUR)]
      const open = await q<{ jobId: string }>(`SELECT "jobId" FROM "CoworkerRigAccess" WHERE "organizationId" = $1 AND "endedAt" IS NULL AND "until" > $2::timestamptz`, who.orgId, now.toISOString())
      if (open.some((o) => o.jobId === a.jobId)) return no('already-open')
      if (open.length >= A_FIRM) return no('too-many')
      const id = randomUUID()
      await q(`INSERT INTO "CoworkerRigAccess" ("id","organizationId","jobId","byUserId","why","at","until") VALUES ($1,$2,$3,$4,$5,$6::timestamptz,$7::timestamptz)`, id, who.orgId, a.jobId, who.userId, why, now.toISOString(), until.toISOString())
      await appendRecord(q, { orgId: who.orgId, event: 'rig-may-look', jobId: a.jobId, actorId: who.userId, summary: `RIG may look at this job for ${a.hours} hours: ${why}` }, now)
      const own = j.userId === who.userId
      await addMessage(q, who.orgId, a.jobId, 'note', `${own ? 'You' : 'An admin'} let RIG look at this job until ${clock(until)}. ${own ? 'It is your own job, so RIG reads all of it.' : 'RIG sees what was done and when, not what you wrote.'}`, null, now)
      if (!own && (await hasBell(q))) await q(`INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo","createdAt") VALUES ($1,$2,$3,'ADMIN_MESSAGE'::"NotificationType",'RIG may look at one of your jobs',$4,$5,$6::timestamptz AT TIME ZONE 'UTC')`,
        randomUUID(), who.orgId, j.userId, `Until ${clock(until)}. An admin allowed it, to find out what went wrong.`, jobLink(a.jobId), now.toISOString())
      return { ok: true as const, id, until }
    })
  }

  end(who: Person, id: string): Promise<boolean> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return false
      const [r] = await q<{ jobId: string }>(`UPDATE "CoworkerRigAccess" SET "endedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "endedAt" IS NULL AND "until" > $3::timestamptz RETURNING "jobId"`, who.orgId, id, this.now().toISOString())
      if (r) await appendRecord(q, { orgId: who.orgId, event: 'rig-may-look-ended', jobId: r.jobId, actorId: who.userId, summary: 'RIG may no longer look at this job' }, this.now())
      return r !== undefined
    })
  }

  list(who: Person): Promise<AccessView[] | null> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return null
      return q<AccessView>(`SELECT a."id", a."jobId", a."why", COALESCE((SELECT u."name" FROM "User" u WHERE u."id" = a."byUserId" AND u."organizationId" = $1), 'Someone who left') AS "by", a."at", LEAST(a."until", COALESCE(a."endedAt", a."until")) AS "until", (a."endedAt" IS NULL AND a."until" > $2::timestamptz) AS "open", a."looks", a."lastLook"
        FROM "CoworkerRigAccess" a WHERE a."organizationId" = $1 ORDER BY a."at" DESC LIMIT 50`, who.orgId, this.now().toISOString())
    })
  }

  /** Only call for someone on RIG's list. Null: not open (any more), or the admin who allowed it is no admin now. */
  async look(id: string): Promise<JobReport | null> {
    const a = await this.cfg.db.tx(async (q) => {
      const [r] = await q<{ organizationId: string; jobId: string; byUserId: string }>(`SELECT "organizationId","jobId","byUserId" FROM "CoworkerRigAccess" WHERE "id" = $1 AND "endedAt" IS NULL AND "until" > $2::timestamptz FOR UPDATE`, id, this.now().toISOString())
      if (!r || !(await isAdmin(q, { orgId: r.organizationId, userId: r.byUserId }))) return null
      // Written before anything is shown: a look that cannot be written down does not happen.
      await q(`UPDATE "CoworkerRigAccess" SET "looks" = "looks" + 1, "lastLook" = $2::timestamptz WHERE "id" = $1`, id, this.now().toISOString())
      await appendRecord(q, { orgId: r.organizationId, event: 'rig-looked', jobId: r.jobId, actorId: 'rig', summary: 'RIG looked at this job' }, this.now())
      return r
    })
    const r = a && (await jobReport(this.cfg.db, { orgId: a.organizationId, userId: a.byUserId }, a.jobId))
    // Only the admin's own job comes with its words.
    return r && (r.goal === null ? withoutNames(r) : r)
  }
}

export const openAccess = (q: Query, now: Date): Promise<RigAccessLine[]> =>
  q<RigAccessLine>(`SELECT "id","organizationId" AS "orgId","until","looks" FROM "CoworkerRigAccess" WHERE "endedAt" IS NULL AND "until" > $1::timestamptz ORDER BY "until" LIMIT 100`, now.toISOString())
