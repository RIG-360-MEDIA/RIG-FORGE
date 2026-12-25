/**
 * A repeating job of someone who left, offered to a colleague (S13). They read exactly what it does and say yes or no; only
 * then does it run, as them, with what they may do themselves. Nothing of it is kept once they answered.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { DAY_MS } from './keep'
import { GROUPS, Mates, type MateFailure, type MateInput } from './mates'
import type { Person } from './passkeys'
import { rupees } from './money'
import { nameOf } from './people'
import { appendRecord } from './record'
import { copyScheduleFiles, dropLeftFiles } from './schedule-files'
import { Schedules, type ScheduleFailure, type ScheduleInput } from './schedules'
import type { StandingRow } from './standing'
import { extrasOf, type Extras } from './standing-set'
import { hasBell } from './take-away'
import { watchSchema, Watches, type Watch, type WatchFailure } from './watches'
import { anyRuleSchema, lookInWords, lookSchema, ruleInWords, type LookRule, type Rule } from './when'

export const OFFER_DAYS = 30
interface Offered extends Omit<ScheduleInput, 'rule'> { rule: Rule | LookRule; /** A coworker the leaver had made: the colleague gets a copy. */ mate: MateInput | null; /** It looks at a web page. */ watch?: Watch }
/** Any time a repeating row can have, also one of a watch. Null: it cannot be read any more. */
export const anyRule = (rule: unknown): Rule | LookRule | null => anyRuleSchema.safeParse(rule).data ?? lookSchema.safeParse(rule).data ?? null
export const anyRuleInWords = (r: Rule | LookRule): string => (r.every === 'hours' ? lookInWords(r) : ruleInWords(r))
/** A folder on their own PC and their own email are nobody else's to watch. */
export const mayGoOn = (s: { kind: string; rule: unknown }): boolean => ['job', 'deadlines', 'page'].includes(s.kind) && anyRule(s.rule) !== null
/** What holds it back or ends it, so the colleague says yes to all of it. */
export function limitsInWords(x: Extras | undefined): string[] {
  if (!x) return []
  const mode = { look: 'It only reads, and puts what it finds on cards.', watch: 'It only reads and tells.', prepare: 'It prepares drafts and files. It sends and changes nothing.' }
  const things = { 'new-file': 'It starts when a new file is in a project.', 'proposal-reply': 'It starts when a proposal is accepted or declined.', question: 'It starts when there is a new question.', event: `It starts when an event in your calendar is new, moved or cancelled${x.outsideToo ? ', also when somebody outside the firm invites' : ''}.`, 'drive-file': `It starts when a new file is in your Google Drive${x.folder ? `, in the folder "${x.folder}"${x.folderOwner ? ` of ${x.folderOwner}` : ''}` : ''}.` }
  return [
    ...(x.onlyIf ? [things[x.onlyIf], ...(x.mode === null || x.mode === 'prepare' ? ['In its first two weeks with you it only writes what it would do.'] : [])] : []), ...(x.mode ? [mode[x.mode]] : []),
    ...(x.doneWhen ? [`It is done when: ${x.doneWhen}`] : []), ...(x.quiet ? [`Not between ${x.quiet.from} and ${x.quiet.to}.`] : []), ...(x.endsOn ? [`Its last day is ${x.endsOn}.`] : []), ...(x.times ? [x.times === 1 ? 'It runs once more.' : `It runs ${x.times} more times.`] : []),
    ...(x.mostRupees ? [`Each run costs at most ${rupees(x.mostRupees * 1_000_000)}.`] : []), ...(x.mostMinutes ? [`Each run works at most ${x.mostMinutes === 1 ? 'one minute' : `${x.mostMinutes} minutes`}.`] : []),
  ]
}
export interface OfferView { id: string; from: string; goal: string; when: string; limits: string[]; coworker: string; ownCoworker: { does: string; instructions: string } | null; /** What a coworker that is copied may use, in words. */ tools: string[]; model: string; /** The page it looks at. */ watches: string | null; project: string | null; needsComputer: boolean; until: Date }
export interface OfferSent { id: string; from: string; to: string; status: 'offered' | 'accepted' | 'refused' | 'over'; at: Date }
export type OfferFailure = 'not-found' | ScheduleFailure | WatchFailure | MateFailure

/** Inside the step in which the person leaves. */
export async function offer(q: Query, orgId: string, a: { scheduleId: string; toUserId: string; byUserId: string }, now: Date): Promise<void> {
  const [s] = await q<{ userId: string; kind: ScheduleInput['kind']; goal: string; coworkerId: string; modelId: string; projectId: string | null; rule: unknown; needsComputer: boolean; watch: unknown } & StandingRow>(`SELECT * FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "id" = $2`, orgId, a.scheduleId)
  if (!s || !mayGoOn(s)) return
  const [m] = s.coworkerId.startsWith('own-') ? await q<MateInput>(`SELECT "name","does","instructions","tools" FROM "CoworkerMate" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, orgId, s.userId, s.coworkerId) : []
  const job: Offered = { kind: s.kind, goal: s.goal, coworkerId: s.coworkerId, modelId: s.modelId, projectId: s.projectId, rule: anyRule(s.rule)!, needsComputer: s.needsComputer, mate: m ?? null,
    // How far it may go, until when and when not goes along, or a job that only reads would come back as one that may send. Only the two weeks of trying begin anew.
    ...(s.watch ? { watch: watchSchema.parse(s.watch) } : { extras: { ...extrasOf(s), tryUntil: undefined } }) }
  const made = await q(
    `INSERT INTO "CoworkerHandOver" ("id","organizationId","scheduleId","fromUserId","toUserId","byUserId","job","status","createdAt","expiresAt") VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'offered',$8::timestamptz,$9::timestamptz) ON CONFLICT DO NOTHING RETURNING "id"`,
    randomUUID(), orgId, a.scheduleId, s.userId, a.toUserId, a.byUserId, JSON.stringify(job), now.toISOString(), new Date(now.getTime() + OFFER_DAYS * DAY_MS).toISOString())
  if (made.length > 0 && (await hasBell(q))) await q(`INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo","createdAt") VALUES ($1,$2,$3,'ADMIN_MESSAGE'::"NotificationType",'Will you go on with a repeating job?','A colleague left. An admin offers you one of their repeating jobs. Look at it and say yes or no.','/dashboard/coworkers/admin',$4::timestamptz AT TIME ZONE 'UTC')`,
    randomUUID(), orgId, a.toUserId, now.toISOString())
}

/** What nobody answered in time is gone. */
export async function endOldOffers(q: Query, orgId: string, now: Date): Promise<void> {
  await q(`UPDATE "CoworkerHandOver" SET "status" = 'over', "job" = NULL, "answeredAt" = $2::timestamptz WHERE "organizationId" = $1 AND "status" = 'offered' AND "expiresAt" <= $2::timestamptz`, orgId, now.toISOString())
  await dropLeftFiles(q, orgId)
}

class Not extends Error { constructor(readonly why: OfferFailure) { super(why) } }

export class HandOvers {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  /** What colleagues who left would like this person to go on with. */
  forMe(who: Person): Promise<OfferView[]> {
    return this.cfg.db.tx(async (q) => {
      const rows = await q<{ id: string; from: string | null; job: Offered; files: string[] | null; project: string | null; model: string | null; until: Date }>(
        `SELECT h."id", (SELECT u."name" FROM "User" u WHERE u."id" = h."fromUserId" AND u."organizationId" = $1) AS "from", h."job", (SELECT p."name" FROM "Project" p WHERE p."id" = h."job"->>'projectId' AND p."organizationId" = $1) AS "project", (SELECT m."name" FROM "CoworkerModel" m WHERE m."organizationId" IN ($1, '*') AND m."id" = h."job"->>'modelId' ORDER BY (m."organizationId" = $1) DESC LIMIT 1) AS "model", (SELECT array_agg(f."name" ORDER BY lower(f."name")) FROM "CoworkerScheduleFile" f WHERE f."organizationId" = $1 AND f."scheduleId" = h."scheduleId") AS "files", h."expiresAt" AS "until"
         FROM "CoworkerHandOver" h WHERE h."organizationId" = $1 AND h."toUserId" = $2 AND h."status" = 'offered' AND h."expiresAt" > $3::timestamptz ORDER BY h."createdAt", h."id"`, who.orgId, who.userId, new Date(this.now()).toISOString())
      return rows.map((r) => ({ id: r.id, from: r.from ?? 'Someone who left', goal: r.job.goal, when: anyRuleInWords(r.job.rule), limits: [...limitsInWords(r.job.extras), ...(r.files ? [`These files go with every run: ${r.files.join(', ')}.`] : [])], coworker: r.job.mate?.name ?? nameOf(r.job.coworkerId), ownCoworker: r.job.mate ? { does: r.job.mate.does, instructions: r.job.mate.instructions } : null, tools: GROUPS.filter((g) => r.job.mate?.tools.includes(g.id)).map((g) => g.name), model: r.model ?? (r.job.modelId ? 'One that is no longer here' : 'The usual one'), watches: r.job.watch?.what === 'page' ? r.job.watch.address : null, project: r.project, needsComputer: r.job.needsComputer, until: r.until }))
    })
  }

  /** For the admin who offered them: how it went, without what the job is. */
  sent(who: Person): Promise<OfferSent[]> {
    return this.cfg.db.tx((q) => q<OfferSent>(
      `SELECT h."id", COALESCE((SELECT u."name" FROM "User" u WHERE u."id" = h."fromUserId" AND u."organizationId" = $1), 'Someone who left') AS "from", COALESCE((SELECT u."name" FROM "User" u WHERE u."id" = h."toUserId" AND u."organizationId" = $1), 'Someone who left') AS "to", h."status", h."createdAt" AS "at"
       FROM "CoworkerHandOver" h WHERE h."organizationId" = $1 AND EXISTS (SELECT 1 FROM "User" a WHERE a."id" = $2 AND a."organizationId" = $1 AND a."isActive" AND a."role"::text IN ('ADMIN','SUPER_ADMIN')) ORDER BY h."createdAt" DESC, h."id" LIMIT 100`, who.orgId, who.userId))
  }

  /** All or nothing: the copy of the coworker, the repeating job, and the answer. */
  async accept(who: Person, id: string): Promise<{ ok: true; scheduleId: string } | { ok: false; why: OfferFailure }> {
    try {
      return await this.cfg.db.tx(async (q) => {
        const job = await this.open(q, who, id)
        const same: { db: CoworkerDb; now: () => number } = { db: { tx: (fn) => fn(q) }, now: this.now }
        let coworkerId = job.coworkerId
        if (job.mate) {
          const m = await new Mates(same).save(who, job.mate)
          // They may have one with this name already.
          const again = !m.ok && m.why === 'name-taken' ? await new Mates(same).save(who, { ...job.mate, name: `${job.mate.name.slice(0, 32)} (2)` }) : m
          if (!again.ok) throw new Not(again.why)
          coworkerId = again.id
        }
        // A watch begins anew: what is on the page today is the first look.
        const s = job.watch ? await new Watches(same).create(who, { watch: job.watch, state: null, task: job.watch.then === 'job' ? job.goal : '', rule: lookSchema.parse(job.rule), coworkerId, /** A watch always names one. */ modelId: job.modelId ?? '', projectId: job.projectId })
          : await new Schedules(same).create(who, { ...job, rule: anyRuleSchema.parse(job.rule), coworkerId })
        if (!s.ok) throw new Not(s.why)
        await this.answer(q, who, id, job.from, 'accepted', s.id)
        return { ok: true as const, scheduleId: s.id }
      })
    } catch (e) {
      if (e instanceof Not) return { ok: false, why: e.why }
      throw e
    }
  }

  async refuse(who: Person, id: string): Promise<{ ok: true } | { ok: false; why: OfferFailure }> {
    try {
      return await this.cfg.db.tx(async (q) => { const { from } = await this.open(q, who, id); await this.answer(q, who, id, from, 'refused', null); return { ok: true as const } })
    } catch (e) {
      if (e instanceof Not) return { ok: false, why: e.why }
      throw e
    }
  }

  private async open(q: Query, who: Person, id: string): Promise<Offered & { from: string }> {
    const [h] = await q<{ job: Offered; from: string }>(`SELECT "job","scheduleId" AS "from" FROM "CoworkerHandOver" WHERE "organizationId" = $1 AND "toUserId" = $2 AND "id" = $3 AND "status" = 'offered' AND "expiresAt" > $4::timestamptz FOR UPDATE`, who.orgId, who.userId, id, new Date(this.now()).toISOString())
    if (!h) throw new Not('not-found')
    return { ...h.job, from: h.from }
  }
  private async answer(q: Query, who: Person, id: string, scheduleId: string, status: 'accepted' | 'refused', newId: string | null): Promise<void> {
    const now = new Date(this.now())
    if (newId) await copyScheduleFiles(q, who.orgId, scheduleId, { userId: who.userId, scheduleId: newId })
    await q(`UPDATE "CoworkerHandOver" SET "status" = $3, "newId" = $4, "job" = NULL, "answeredAt" = $5::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id, status, newId, now.toISOString())
    await dropLeftFiles(q, who.orgId)
    await appendRecord(q, { orgId: who.orgId, event: `repeat-${status}`, actorId: who.userId, summary: status === 'accepted' ? 'took over a repeating job of someone who left' : 'did not take over a repeating job of someone who left' }, now)
  }
}
