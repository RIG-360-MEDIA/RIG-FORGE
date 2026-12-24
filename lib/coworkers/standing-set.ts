/** What a person sets for work that goes on by itself: how far it may go, until when, its quiet hours; changing it later; running it now. */
import { z } from 'zod'

import type { Query } from './db'
import { newThings } from './happenings'
import { coworkerFor } from './mates'
import { rupees } from './money'
import type { Person } from './passkeys'
import { appendRecord, cutText } from './record'
import { begin, nextWithin, quietUntil, type StandingRow } from './standing'
import { MAX_GOAL, mayWorkOn, OPEN, startJob, type StartFailure } from './start'
import { canTry, lastTryDay } from './trigger-try'
import { anyRuleSchema, clockInWords, dayInWords, lookSchema, nextLook, ruleInWords, type Rule } from './when'

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
export const extrasSchema = z.strictObject({
  /** look: puts cards. watch: reads and reports. prepare: drafts, no sending. null: asks before each change, like any job. */
  mode: z.enum(['look', 'watch', 'prepare']).nullable(),
  doneWhen: z.string().trim().min(3).max(500).nullable(),
  endsOn: z.iso.date().nullable(),
  quiet: z.strictObject({ from: clock, to: clock }).refine((h) => h.from !== h.to, 'the hours are the same').nullable(),
  onlyIf: z.enum(['new-file', 'proposal-reply', 'question', 'event', 'drive-file']).nullable(),
  /** For `drive-file`: only files of this folder. Its number at Google counts, its name and owner are for people (drive-folder.ts). */
  folder: z.string().trim().min(1).max(200).nullable().optional(),
  folderId: z.string().regex(/^[\w-]{1,200}$/).nullable().optional(),
  folderOwner: z.string().max(254).nullable().optional(),
  /** For `event`: also invitations of people outside the firm. */
  outsideToo: z.boolean().nullable().optional(),
  /** So many more runs by itself, then it ends. */
  times: z.int().min(1).max(999).nullable().optional(),
  /** For one that is started by something in Forge: until this day it only writes what it would do. Left out: two weeks. null: it works at once. */
  tryUntil: z.iso.date().nullable().optional(),
  /** One run costs at most so many rupees, and works at most so many minutes; then it ends. */
  mostRupees: z.number().min(1).max(100_000).nullable().optional(),
  mostMinutes: z.int().min(1).max(600).nullable().optional(),
})
export type Extras = z.infer<typeof extrasSchema>
export const NO_EXTRAS: Extras = { mode: null, doneWhen: null, endsOn: null, quiet: null, onlyIf: null, times: null }

const folderOf = (x: Extras): Array<string | null> => (x.onlyIf === 'drive-file' && x.folder ? [x.folder, x.folderId ?? null, x.folderOwner ?? null] : [null, null, null])

export async function keepExtras(q: Query, orgId: string, id: string, x: Extras, now: Date): Promise<void> {
  await q(`UPDATE "CoworkerSchedule" SET "mode" = $3, "doneWhen" = $4, "endsOn" = $5, "quietFrom" = $6, "quietTo" = $7, "onlyIf" = $8, "timesLeft" = $9::int, "tryUntil" = $10, "mostMicros" = $11::bigint, "mostMinutes" = $12::int, "driveFolder" = $13, "driveFolderId" = $14, "driveFolderOwner" = $15, "outsideToo" = $16::boolean WHERE "organizationId" = $1 AND "id" = $2`,
    orgId, id, x.mode, x.doneWhen, x.endsOn, x.quiet?.from ?? null, x.quiet?.to ?? null, x.onlyIf, x.times ?? null, !canTry(x) ? null : x.tryUntil === undefined ? lastTryDay(now) : x.tryUntil, x.mostRupees ? Math.round(x.mostRupees * 1_000_000) : null, x.mostMinutes ?? null, ...folderOf(x), x.onlyIf === 'event' && x.outsideToo === true)
}
export const extrasOf = (s: StandingRow): Extras => ({
  mode: s.mode as Extras['mode'], doneWhen: s.doneWhen, endsOn: s.endsOn, quiet: s.quietFrom && s.quietTo ? { from: s.quietFrom, to: s.quietTo } : null, onlyIf: s.onlyIf, times: s.timesLeft, tryUntil: s.tryUntil, mostRupees: s.mostMicros === null ? null : Number(s.mostMicros) / 1_000_000, mostMinutes: s.mostMinutes, folder: s.driveFolder, folderId: s.driveFolderId, folderOwner: s.driveFolderOwner, outsideToo: s.outsideToo ? true : null,
})

export type SettingsFault = 'never-comes' | 'only-its-time' | 'which-folder'
/** The one check of all settings: when it is made by hand, by a coworker, and when it is changed. */
export function settingsFault(kind: string, rule: Rule, x: Extras, now: Date): SettingsFault | null {
  // Reminders before a deadline have their own task: only their time can be set.
  if (kind === 'deadlines' && x.onlyIf) return 'only-its-time'
  // A name alone could be anybody's folder.
  if (x.onlyIf === 'drive-file' && x.folder && !x.folderId) return 'which-folder'
  return !nextWithin(rule, x.endsOn, now) || (rule.every === 'happening' && !x.onlyIf) ? 'never-comes' : null
}

const MODES: Readonly<Record<NonNullable<Extras['mode']>, string>> = { look: 'Only reads, and puts what it finds on cards', watch: 'Only reads and reports', prepare: 'Only prepares: nothing is sent or changed' }
const ONLY_IF: Readonly<Record<NonNullable<Extras['onlyIf']>, string>> = { 'new-file': 'Only when a new file has come in', 'proposal-reply': 'Only when a proposal was answered', question: 'Only when somebody has asked a question', event: 'Only when an event in the calendar is new, moved or cancelled', 'drive-file': 'Only when a new file is in Google Drive' }
const day = (d: string): string => dayInWords(new Date(`${d}T12:00:00+05:30`))
/** Every setting as one line: on the card a person agrees to, and in the list. */
export function settingsInWords(x: Extras): string[] {
  return [
    ...(x.mode ? [MODES[x.mode]] : []), ...(x.onlyIf ? [`${ONLY_IF[x.onlyIf]}${x.onlyIf === 'drive-file' && x.folder ? `, in the folder "${x.folder}"${x.folderOwner ? ` of ${x.folderOwner}` : ''}` : ''}${x.onlyIf === 'event' && x.outsideToo ? ', also when somebody outside the firm invites' : ''}`] : []), ...(x.quiet ? [`Not between ${clockInWords(x.quiet.from)} and ${clockInWords(x.quiet.to)}`] : []),
    ...(x.times ? [x.times === 1 ? 'Runs once more, then it ends' : `Runs ${x.times} more times, then it ends`] : []), ...(x.endsOn ? [`Last day: ${day(x.endsOn)}`] : []), ...(x.doneWhen ? [`Until this is reached: ${x.doneWhen}`] : []),
    ...(x.mostRupees ? [`Each run costs at most ${rupees(x.mostRupees * 1_000_000)}`] : []), ...(x.mostMinutes ? [`Each run works at most ${x.mostMinutes === 1 ? 'one minute' : `${x.mostMinutes} minutes`}`] : []),
    ...(x.tryUntil ? [`Until ${day(x.tryUntil)} it only writes what it would do`] : []),
  ]
}

/** The next dates, as they will really come: after quiet hours, and not after the last day. */
export function nextDates(rule: Rule, x: Pick<Extras, 'endsOn' | 'quiet' | 'times'>, now: Date, many = 3): Date[] {
  if (rule.every === 'happening') return [] // nobody knows when
  const out: Date[] = []
  for (let from = now; out.length < Math.min(many, x.times ?? many);) {
    const next = nextWithin(rule, x.endsOn, from)
    if (!next) break
    out.push(quietUntil({ quietFrom: x.quiet?.from ?? null, quietTo: x.quiet?.to ?? null }, next) ?? next)
    from = next
  }
  return out
}

interface Full extends StandingRow { createdAt: Date; freshFrom: Date | null; kind: string; projectId: string | null; coworkerId: string; modelId: string; rule: unknown; status: string; byHand: string[] }

// --- running it now ----------------------------------------------------------------------------------------------------

/** "Run now", and the first run right after it was made. The usual turns stay as they are. */
export async function runNow(q: Query, who: Person, id: string, now: Date, first = false): Promise<{ ok: true; id: string } | { ok: false; why: StartFailure | 'not-found' | 'already-running' | 'only-by-itself' }> {
  const [s] = await q<Full>(`SELECT * FROM "CoworkerSchedule" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 FOR UPDATE`, id, who.orgId, who.userId)
  if (!s) return { ok: false, why: 'not-found' }
  // Reminders before a deadline, and a watch: there is no task to run.
  if (s.kind !== 'job') return { ok: false, why: 'only-by-itself' }
  if ((await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "scheduleId" = $2 AND "status" = ANY($3::text[]) LIMIT 1`, who.orgId, id, OPEN)).length > 0) return { ok: false, why: 'already-running' }
  const r = await startJob(q, who, { goal: s.goal, coworkerId: s.coworkerId, modelId: s.modelId, projectId: s.projectId, turn: { scheduleId: s.id, dueAt: now } }, now)
  if (!r.ok) return r
  await begin(q, s, r.id, now, now, first, s.onlyIf ? await newThings(q, who, s, s.onlyIf) : [])
  await q(`UPDATE "CoworkerSchedule" SET "lastAt" = $2::timestamptz WHERE "id" = $1`, id, now.toISOString())
  return r
}

// --- changing it -------------------------------------------------------------------------------------------------------

export const editSchema = z.strictObject({
  goal: z.string().trim().min(1).max(MAX_GOAL), rule: anyRuleSchema, coworkerId: z.string().max(60), modelId: z.string().max(200), projectId: z.string().max(60).nullable(), needsComputer: z.boolean(),
  ...extrasSchema.shape,
}).partial()
export type Edit = z.infer<typeof editSchema>
export type EditResult = { ok: true; when: string; next: Date[]; /** What the person set by hand, so the proposal left it alone. */ leftAlone: string[] } | { ok: false; why: 'not-found' | 'empty' | 'no-such-coworker' | 'no-such-model' | 'no-such-project' | 'never-comes' | 'only-its-time' | 'which-folder' | 'is-a-watch' }

/**
 * The person's own change is the yes. A proposal of a coworker, once the person took it, never overwrites a field the
 * person set by hand before.
 */
export async function editSchedule(q: Query, who: Person, id: string, wanted: Edit, now: Date, by: 'person' | 'proposal' = 'person'): Promise<EditResult> {
  const [s] = await q<Full>(`SELECT * FROM "CoworkerSchedule" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "status" <> 'ended' FOR UPDATE`, id, who.orgId, who.userId)
  if (!s) return { ok: false, why: 'not-found' }
  // What it looks at and how often belong together: it is removed and made again.
  if (s.kind !== 'job' && s.kind !== 'deadlines') return { ok: false, why: 'is-a-watch' }
  const leftAlone = by === 'proposal' ? Object.keys(wanted).filter((k) => s.byHand.includes(k)) : []
  const e = Object.fromEntries(Object.entries(wanted).filter(([k, v]) => v !== undefined && !leftAlone.includes(k))) as Edit
  if (s.kind === 'deadlines' && (e.goal !== undefined || e.coworkerId !== undefined || e.onlyIf)) return { ok: false, why: 'only-its-time' }
  const kept = anyRuleSchema.safeParse(s.rule).data
  const rule = e.rule ?? kept
  if (!rule) return { ok: false, why: 'never-comes' }
  if (e.coworkerId !== undefined && !(await coworkerFor(q, who, e.coworkerId))) return { ok: false, why: 'no-such-coworker' }
  if (e.modelId !== undefined && (await q(`SELECT 1 AS x FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') AND "id" = $2 AND "enabled"`, who.orgId, e.modelId)).length === 0) return { ok: false, why: 'no-such-model' }
  if (e.projectId && !(await mayWorkOn(q, who, e.projectId))) return { ok: false, why: 'no-such-project' }
  const x: Extras = { ...extrasOf(s), ...Object.fromEntries(Object.entries(e).filter(([k]) => k in extrasSchema.shape)) }
  // Another folder: the number and owner of the old one say nothing about it.
  if (e.folder !== undefined && e.folderId === undefined && e.folder !== s.driveFolder) Object.assign(x, { folderId: null, folderOwner: null })
  // It becomes one that something in Forge starts: new again.
  if (e.tryUntil === undefined && !canTry(s) && canTry(x)) x.tryUntil = undefined
  const fault = settingsFault(s.kind, rule, x, now)
  const next = nextWithin(rule, x.endsOn, now)
  if (fault || !next) return { ok: false, why: fault ?? 'never-comes' }
  const fresh = e.goal !== undefined || e.coworkerId !== undefined || e.modelId !== undefined
  await q(
    `UPDATE "CoworkerSchedule" SET "goal" = $2, "rule" = $3::jsonb, "coworkerId" = $4, "modelId" = $5, "projectId" = $6, "needsComputer" = COALESCE($7::boolean, "needsComputer"),
       "nextAt" = CASE WHEN "status" = 'on' THEN $8::timestamptz ELSE "nextAt" END, "dueAt" = NULL, "faults" = 0, "retries" = 0, "badRuns" = CASE WHEN $9::boolean THEN 0 ELSE "badRuns" END, "freshFrom" = CASE WHEN $9::boolean THEN $10::timestamptz ELSE "freshFrom" END,
       "byHand" = CASE WHEN $11::boolean THEN ARRAY(SELECT DISTINCT unnest("byHand" || $12::text[]) ORDER BY 1) ELSE "byHand" END WHERE "id" = $1`,
    id, e.goal ?? s.goal, JSON.stringify(rule), e.coworkerId ?? s.coworkerId, e.modelId ?? s.modelId, e.projectId !== undefined ? e.projectId : s.projectId, e.needsComputer ?? null,
    next.toISOString(), fresh, now.toISOString(), by === 'person', Object.keys(e))
  await keepExtras(q, who.orgId, id, x, now)
  await appendRecord(q, { orgId: who.orgId, event: 'schedule-changed', jobId: null, actorId: who.userId, summary: `${ruleInWords(rule)}: ${cutText((e.goal ?? s.goal).replace(/\s+/g, ' '), 200)}` }, now)
  return { ok: true, when: ruleInWords(rule), next: nextDates(rule, x, now), leftAlone }
}

export const SAID_TO_END = 'said-to-end'
/** The goal is reached, says the person: it ends for good, and its last word is kept. */
export async function endSchedule(q: Query, who: Person, id: string, why: string, now: Date): Promise<boolean> {
  const rows = await q<{ goal: string }>(`UPDATE "CoworkerSchedule" SET "status" = 'ended', "statusReason" = $4, "nextAt" = NULL, "dueAt" = NULL WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "status" <> 'ended' RETURNING "goal"`, id, who.orgId, who.userId, why)
  if (rows[0]) await appendRecord(q, { orgId: who.orgId, event: 'schedule-ended', jobId: null, actorId: who.userId, summary: `${why}: ${cutText(rows[0].goal, 200)}` }, now)
  return rows.length === 1
}

/** Taken back: a job that a coworker ended at the person's word stands as it stood before, with its notes, files and runs. */
export async function openSchedule(q: Query, who: Person, id: string, status: 'on' | 'paused', now: Date): Promise<boolean> {
  const [s] = await q<Full>(`SELECT * FROM "CoworkerSchedule" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "status" = 'ended' AND "statusReason" = '${SAID_TO_END}' FOR UPDATE`, id, who.orgId, who.userId)
  if (!s) return false
  const [often, rule] = [lookSchema.safeParse(s.rule).data, anyRuleSchema.safeParse(s.rule).data]
  const next = rule ? nextWithin(rule, s.endsOn, now) : often ? nextLook(often, now) : null
  if (status === 'on' && !next) return false
  await q(`UPDATE "CoworkerSchedule" SET "status" = $2, "statusReason" = NULL, "nextAt" = $3::timestamptz, "faults" = 0, "retries" = 0, "badRuns" = 0, "freshFrom" = $4::timestamptz WHERE "id" = $1`, id, status, status === 'on' ? next!.toISOString() : null, now.toISOString())
  await appendRecord(q, { orgId: who.orgId, event: 'schedule-changed', jobId: null, actorId: who.userId, summary: `it goes on after all: ${cutText(s.goal, 200)}` }, now)
  return true
}

// --- before a run ------------------------------------------------------------------------------------------------------

const UNREAD_LIMIT = 5
/** Five results within a morning are not five that nobody wants. */
const UNREAD_FOR_MS = 3 * 86_400_000
/** Its last results, those that rang the bell, were never looked at. */
/** A run that broke has no result to read, and the same fault rings only once: such runs are not counted here. */
export async function neverRead(q: Query, s: { id: string; organizationId: string; userId: string; freshFrom?: Date | null }, now: Date): Promise<boolean> {
  const rows = await q<{ seen: boolean; at: Date }>(
    `SELECT j."createdAt" AS "at", (j."seenAt" IS NOT NULL OR EXISTS (SELECT 1 FROM "Notification" n WHERE n."organizationId" = $1 AND n."userId" = $3 AND n."linkTo" = '/dashboard/coworkers?job=' || j."id" AND n."read")
        OR EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" = j."id" AND m."role" = 'person')) AS "seen"
     FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."scheduleId" = $2 AND j."parentJobId" IS NULL AND j."status" = 'done' AND j."outcome" IS DISTINCT FROM 'nothing-new'
       AND j."createdAt" > COALESCE($4::timestamptz, '-infinity') ORDER BY j."createdAt" DESC, j."id" DESC LIMIT ${UNREAD_LIMIT}`, s.organizationId, s.id, s.userId, s.freshFrom?.toISOString() ?? null)
  return rows.length === UNREAD_LIMIT && rows.every((r) => !r.seen) && now.getTime() - rows.at(-1)!.at.getTime() >= UNREAD_FOR_MS
}

/** The page calls this when the person opens a job. */
export async function markSeen(q: Query, who: Person, jobId: string, now: Date): Promise<void> {
  await q(`UPDATE "CoworkerJob" SET "seenAt" = $4::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "seenAt" IS NULL`, who.orgId, who.userId, jobId, now.toISOString())
}

