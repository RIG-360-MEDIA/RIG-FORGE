/**
 * Tells one named person, once, when something is wrong, and once more when it is over (S16). What is wrong with Forge itself
 * goes to someone of RIG; what concerns one firm goes to the person its admin chose. Each look works it out from the tables,
 * so nothing is lost when a worker stops. That no worker is alive is noticed by the web app, see `noticeSilence`.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { hoursOf, opensAt } from './model-hours'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { isAdmin } from './staff'
import { hasBell } from './take-away'

export type AlertKind = 'gate' | 'door' | 'line' | 'worker' | 'yes' | 'money-80' | 'money-100' | 'model'
/** With Forge itself, not with one firm. */
export const SYSTEM = '*'
const MIN = 60_000
export const LIMITS = {
  silentMs: 3 * MIN, stoppedMs: 10 * MIN, /** Faults of one part in a quarter of an hour. */ faults: 5, failedCalls: 5, inALine: 5, lineMs: 5 * MIN, longestMs: 30 * MIN, yesMs: 4 * 60 * MIN, calmMs: 5 * MIN, misses: 3, windowMs: 15 * MIN,
} as const
const KEEP_DAYS = 90
/** What the gate does by itself, as the worker names it when it fails. */
const GATE_PARTS = ['find approved', 'carry out', 'wake', 'sweep gate', 'look again', 'may it work']
/** Ended by a person, or by the text itself: that is no fault of a machine. */
const NO_FAULT = ['stopped', 'too-long', 'stronger-too-long', 'interrupted']

export interface Wrong { orgId: string; kind: AlertKind; target: string; n: number; /** Only for the note: names of people of this firm. */ names?: string[] }
export interface ToldTo { userOrgId: string; userId: string; name: string }
export interface AlertView { kind: AlertKind; words: string; since: Date; over: Date | null; told: string | null }
export interface AlertsView { to: ToldTo | null; people: Array<{ id: string; name: string }>; open: AlertView[]; before: AlertView[] }

const some = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${n} ${many}`)
/** What the note says. No words of a job, a mail or a card. */
export function wordsOf(a: { kind: AlertKind; n: number; target?: string; names?: readonly string[] }, over: boolean): { title: string; body: string } {
  const names = (a.names ?? []).slice(0, 3).join(', ')
  const w: Record<AlertKind, [string, string, string, string]> = {
    gate: ['Coworkers cannot carry things out', 'What people said yes to is not being carried out. Nothing is lost: it waits.', 'Coworkers carry things out again', 'What waited is being done now.'],
    door: ['The models fail', `${some(a.n, 'question', 'questions')} to the models failed in the last quarter of an hour.${a.target === 'own' ? ' It is a model your company added: look whether its key still works.' : ''}`, 'The models answer again', 'Jobs go on.'],
    line: ['Jobs wait too long', `${some(a.n, 'job waits', 'jobs wait')} for its turn. More comes in than gets done.`, 'The line is short again', 'New jobs start soon after they are asked for.'],
    worker: ['Coworkers stand still', 'The program that does the work gives no sign of life. No job moves until it runs again.', 'Coworkers work again', 'The program that does the work is back.'],
    yes: ['Something waits for a yes', `${some(a.n, 'request has', 'requests have')} waited for more than 4 hours.${names ? ` They wait for ${names}.` : ''} After a day they are dropped.`, 'Nothing waits too long any more', 'Every request was answered, or has run out.'],
    'money-80': ['Most of the money is used', `${a.n} % of this month's limit for models is used.`, 'The money is fine again', 'Less than 80 % of the limit is used now.'],
    'money-100': ['The money for models is used up', 'The limit for this month is reached. Jobs with paid models stand still until you raise it.', 'There is money for models again', 'Jobs with paid models can go on.'],
    model: ['Our own model does not answer', 'The machine our own model runs on gave no answer several times in a row.', 'Our own model answers again', 'Jobs with it go on.'],
  }
  const t = w[a.kind]
  return over ? { title: t[2], body: t[3] } : { title: t[0], body: t[1] }
}

export interface AlertsConfig { db: CoworkerDb; now?: () => number; /** Is this machine of ours there? Asked once in a round for each. */ ping?: (m: { id: string; address: string; keyRef: string | null }) => Promise<boolean> }

export class Alerts {
  private readonly now: () => Date
  private readonly missed = new Map<string, number>()
  private cleanedAt = 0
  constructor(private readonly cfg: AlertsConfig) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  /** One look at everything, by the worker. */
  async look(): Promise<void> {
    const models = await this.models()
    await this.cfg.db.tx(async (q) => {
      const wrong = [...(await systemWrong(q, this.now())), ...models, ...(await firmsWrong(q, this.now()))]
      await settle(q, wrong, this.now(), (k) => k !== 'worker')
    })
    if (this.now().getTime() - this.cleanedAt < 24 * 60 * MIN) return
    this.cleanedAt = this.now().getTime()
    await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerAlert" WHERE "overAt" < $1::timestamptz`, new Date(this.now().getTime() - KEEP_DAYS * 24 * 60 * MIN).toISOString()))
  }

  /** Three misses in a row. A machine that is only busy still answers this small question. */
  private async models(): Promise<Wrong[]> {
    const { ping } = this.cfg
    if (!ping) return []
    const rows = await this.cfg.db.tx((q) => q<{ id: string; address: string; keyRef: string | null; settings: unknown }>(`SELECT "id","address","keyRef","settings" FROM "CoworkerModel" WHERE "organizationId" = '*' AND "isPrivate" AND "enabled" ORDER BY "id" LIMIT 20`))
    const out: Wrong[] = []
    for (const m of rows) {
      const n = isOffNow(m.settings, this.now()) || (await ping(m).catch(() => false)) ? 0 : (this.missed.get(m.id) ?? 0) + 1
      this.missed.set(m.id, n)
      if (n >= LIMITS.misses) out.push({ orgId: SYSTEM, kind: 'model', target: m.id, n })
    }
    return out
  }

  show(who: Person): Promise<AlertsView | null> { return this.cfg.db.tx(async (q) => ((await isAdmin(q, who)) ? viewOf(q, who.orgId, who.orgId) : null)) }
  /** Only call for someone on RIG's list. */
  showRig(who: Person): Promise<AlertsView> { return this.cfg.db.tx((q) => viewOf(q, SYSTEM, who.orgId)) }

  /** An admin names who is told. For the system it is someone of RIG, and the caller has looked at RIG's list. */
  name(who: Person, userId: string, system = false): Promise<{ ok: true } | { ok: false; why: 'not-allowed' | 'not-found' }> {
    return this.cfg.db.tx(async (q) => {
      if (!system && !(await isAdmin(q, who))) return { ok: false as const, why: 'not-allowed' as const }
      if (!(await active(q, who.orgId, userId))) return { ok: false as const, why: 'not-found' as const }
      await q(
        `INSERT INTO "CoworkerAlertTo" ("organizationId","userOrgId","userId","byUserId","at") VALUES ($1,$2,$3,$4,$5::timestamptz)
         ON CONFLICT ("organizationId") DO UPDATE SET "userOrgId" = EXCLUDED."userOrgId", "userId" = EXCLUDED."userId", "byUserId" = EXCLUDED."byUserId", "at" = EXCLUDED."at"`, system ? SYSTEM : who.orgId, who.orgId, userId, who.userId, this.now().toISOString())
      if (!system) await appendRecord(q, { orgId: who.orgId, event: 'alerts-to', actorId: who.userId, summary: 'chose who is told when something is wrong' }, this.now())
      return { ok: true as const }
    })
  }
}

/** For the web app: nobody else can see that no worker is alive. Cheap enough for once a minute. */
export async function noticeSilence(db: CoworkerDb, nowMs = Date.now()): Promise<boolean> {
  const now = new Date(nowMs)
  return db.tx(async (q) => {
    const silent = await workerSilent(q, now)
    const open = await q(`SELECT 1 AS x FROM "CoworkerAlert" WHERE "organizationId" = '${SYSTEM}' AND "kind" = 'worker' AND "overAt" IS NULL`)
    if (silent || open.length > 0) await settle(q, silent ? [{ orgId: SYSTEM, kind: 'worker', target: '', n: 1 }] : [], now, (k) => k === 'worker')
    return silent
  })
}

/** Stopped on purpose may take a little longer: a new build is being put in place. Never started: nobody waits for it. */
export async function workerSilent(q: Query, now: Date): Promise<boolean> {
  const [w] = await q<{ alive: Date | null; stopped: Date | null }>(`SELECT max("seenAt") FILTER (WHERE "stoppedAt" IS NULL) AS "alive", max("stoppedAt") AS "stopped" FROM "CoworkerWorker"`)
  const [alive, stopped] = [w?.alive?.getTime() ?? 0, w?.stopped?.getTime() ?? 0]
  if (alive === 0 && stopped === 0) return false
  return now.getTime() - (stopped > alive ? stopped + LIMITS.stoppedMs - LIMITS.silentMs : alive) > LIMITS.silentMs
}

/** Off by its hours is not a fault. A quarter of an hour to wake up is not one either. */
function isOffNow(settings: unknown, now: Date): boolean {
  const hours = hoursOf(settings)
  return hours !== null && [now, new Date(now.getTime() - LIMITS.windowMs)].some((t) => opensAt(hours, t) !== null)
}

async function systemWrong(q: Query, now: Date): Promise<Wrong[]> {
  const out: Wrong[] = []
  const since = new Date(now.getTime() - LIMITS.windowMs).toISOString()
  const [gate] = await q<{ n: number }>(`SELECT COALESCE(sum("n"), 0)::int AS n FROM "CoworkerFault" WHERE "part" = ANY($1::text[]) AND "lastAt" > $2::timestamptz`, GATE_PARTS, since)
  if (gate!.n >= LIMITS.faults) out.push({ orgId: SYSTEM, kind: 'gate', target: '', n: gate!.n })
  // A model a firm added itself has a key of that firm: only its own admin can put that right.
  const calls = await q<{ o: string; settings: unknown; bad: number; all: number }>(
    `SELECT CASE WHEN own."id" IS NOT NULL THEN c."organizationId" ELSE '${SYSTEM}' END AS o, COALESCE(own."settings", sys."settings") AS "settings", (count(*) FILTER (WHERE c."status" = 'failed'))::int AS "bad", count(*)::int AS "all"
     FROM "CoworkerModelCall" c LEFT JOIN "CoworkerModel" own ON own."organizationId" = c."organizationId" AND own."id" = c."modelId" LEFT JOIN "CoworkerModel" sys ON sys."organizationId" = '${SYSTEM}' AND sys."id" = c."modelId"
     WHERE c."status" <> 'running' AND c."finishedAt" > $1::timestamptz AND NOT COALESCE(c."reason", '') = ANY($2::text[]) GROUP BY 1, 2`, since, NO_FAULT)
  const doors = new Map<string, { bad: number; all: number }>()
  for (const c of calls.filter((x) => !isOffNow(x.settings, now))) { const had = doors.get(c.o); doors.set(c.o, { bad: c.bad + (had?.bad ?? 0), all: c.all + (had?.all ?? 0) }) }
  for (const [o, d] of doors) if (d.bad >= LIMITS.failedCalls && d.bad * 2 >= d.all) out.push({ orgId: o, kind: 'door', target: o === SYSTEM ? '' : 'own', n: d.bad })
  // A job that is to be taken up later, for example when its model is on again, stands in no line until then.
  const [line] = await q<{ n: number; oldest: Date | null }>(`SELECT count(*)::int AS n, min(GREATEST("updatedAt", "notBefore")) AS "oldest" FROM "CoworkerJob" WHERE "status" = 'queued' AND GREATEST("updatedAt", "notBefore") < $1::timestamptz`, new Date(now.getTime() - LIMITS.lineMs).toISOString())
  if (line!.n >= LIMITS.inALine || (line!.oldest && now.getTime() - line!.oldest.getTime() > LIMITS.longestMs)) out.push({ orgId: SYSTEM, kind: 'line', target: '', n: line!.n })
  return out
}

async function firmsWrong(q: Query, now: Date): Promise<Wrong[]> {
  const cards = await q<{ o: string; n: number; people: string[] }>(
    `SELECT a."organizationId" AS o, count(*)::int AS n, array_agg(DISTINCT COALESCE(a."seniorUserId", j."userId")) AS "people" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."id" = a."jobId" AND j."organizationId" = a."organizationId"
     WHERE a."status" = 'waiting' AND a."createdAt" < $1::timestamptz AND (a."expiresAt" IS NULL OR a."expiresAt" > $2::timestamptz) GROUP BY 1`, new Date(now.getTime() - LIMITS.yesMs).toISOString(), now.toISOString())
  const out: Wrong[] = []
  for (const c of cards) {
    const names = await q<{ name: string }>(`SELECT "name" FROM "User" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) ORDER BY "name" LIMIT 4`, c.o, c.people)
    out.push({ orgId: c.o, kind: 'yes', target: '', n: c.n, names: names.map((x) => x.name) })
  }
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
  // Counted as the model door counts it, so both say the same.
  const money = await q<{ o: string; percent: number; full: boolean }>(
    `SELECT b."organizationId" AS o, CASE WHEN b."limitMicros" = 0 THEN 0 ELSE LEAST(floor(s."used" * 100 / b."limitMicros"), 999)::int END AS "percent",
       EXISTS (SELECT 1 FROM (SELECT "event","summary","at" FROM "CoworkerRecord" WHERE "organizationId" = b."organizationId" ORDER BY "seq" DESC LIMIT 500) r WHERE r."event" = 'model-refused' AND r."summary" LIKE '%money-limit (firm)' AND r."at" >= GREATEST($1::timestamptz, $2::timestamptz)) AS "full"
     FROM "CoworkerBudget" b JOIN LATERAL (SELECT COALESCE(sum(COALESCE(c."costMicros", c."reservedMicros")), 0) AS "used" FROM "CoworkerModelCall" c WHERE c."organizationId" = b."organizationId" AND c."createdAt" >= $1::timestamptz) s ON true
     WHERE b."scope" = 'firm' AND b."target" = '*'`, month, new Date(now.getTime() - 60 * MIN).toISOString())
  for (const m of money) {
    if (m.percent >= 80) out.push({ orgId: m.o, kind: 'money-80', target: '', n: m.percent })
    if (m.percent >= 100 || (m.full && m.percent >= 80)) out.push({ orgId: m.o, kind: 'money-100', target: '', n: m.percent })
  }
  return out
}

/** Opens what is new, ends what has been good for some minutes, and tells each of both once. */
async function settle(q: Query, wrong: readonly Wrong[], now: Date, mine: (k: AlertKind) => boolean): Promise<void> {
  const at = now.toISOString()
  // Several workers look at the same time: only one of them tells.
  await q(`SELECT pg_advisory_xact_lock(7270)::text`)
  for (const w of wrong) await q(`INSERT INTO "CoworkerAlert" ("id","organizationId","kind","target","n","since") VALUES ($1,$2,$3,$4,$5::int,$6::timestamptz) ON CONFLICT ("organizationId","kind","target") WHERE "overAt" IS NULL DO UPDATE SET "n" = EXCLUDED."n", "calmSince" = NULL`, randomUUID(), w.orgId, w.kind, w.target, w.n, at)
  const bell = await hasBell(q)
  const open = await q<{ id: string; organizationId: string; kind: AlertKind; target: string; n: number; calmSince: Date | null; toldAt: Date | null; toldTo: string | null }>(`SELECT * FROM "CoworkerAlert" WHERE "overAt" IS NULL ORDER BY "since","id"`)
  for (const a of open.filter((x) => mine(x.kind))) {
    const still = wrong.find((w) => w.orgId === a.organizationId && w.kind === a.kind && w.target === a.target)
    if (still) {
      const to = a.toldAt === null && bell ? await personFor(q, a.organizationId) : null
      if (to) { await ring(q, to, wordsOf(still, false), a.organizationId === SYSTEM, now); await q(`UPDATE "CoworkerAlert" SET "toldAt" = $2::timestamptz, "toldTo" = $3 WHERE "id" = $1`, a.id, at, to.userId) }
    } else if (a.calmSince === null) await q(`UPDATE "CoworkerAlert" SET "calmSince" = $2::timestamptz WHERE "id" = $1`, a.id, at)
    else if (now.getTime() - a.calmSince.getTime() >= LIMITS.calmMs) {
      const to = a.toldAt !== null && bell ? await personFor(q, a.organizationId) : null
      if (to) await ring(q, to, wordsOf(a, true), a.organizationId === SYSTEM, now)
      await q(`UPDATE "CoworkerAlert" SET "overAt" = $2::timestamptz, "overToldAt" = $3::timestamptz WHERE "id" = $1`, a.id, at, to ? at : null)
    }
  }
}

const active = async (q: Query, orgId: string, userId: string): Promise<boolean> => (await q(`SELECT 1 AS x FROM "User" WHERE "organizationId" = $1 AND "id" = $2 AND "isActive"`, orgId, userId)).length === 1
/** The named person. When nobody is named, or they left, an admin of the firm, so it is not told to nobody. */
async function personFor(q: Query, orgId: string): Promise<ToldTo | null> {
  const [t] = await q<ToldTo>(`SELECT t."userOrgId", t."userId", u."name" FROM "CoworkerAlertTo" t JOIN "User" u ON u."id" = t."userId" AND u."organizationId" = t."userOrgId" AND u."isActive" WHERE t."organizationId" = $1`, orgId)
  if (t || orgId === SYSTEM) return t ?? null
  const [a] = await q<ToldTo>(`SELECT "organizationId" AS "userOrgId", "id" AS "userId", "name" FROM "User" WHERE "organizationId" = $1 AND "isActive" AND "role"::text IN ('SUPER_ADMIN','ADMIN') ORDER BY "role"::text DESC, "id" LIMIT 1`, orgId)
  return a ?? null
}
const ring = (q: Query, to: ToldTo, w: { title: string; body: string }, system: boolean, now: Date): Promise<unknown> =>
  q(`INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo","createdAt") VALUES ($1,$2,$3,'ADMIN_MESSAGE'::"NotificationType",$4,$5,$7,$6::timestamptz AT TIME ZONE 'UTC')`, randomUUID(), to.userOrgId, to.userId, w.title, w.body, now.toISOString(), `/dashboard/coworkers/admin?part=${system ? 'rig' : 'alerts'}`)

async function viewOf(q: Query, orgId: string, peopleOf: string): Promise<AlertsView> {
  const rows = await q<{ kind: AlertKind; n: number; since: Date; overAt: Date | null; name: string | null }>(
    `SELECT a."kind", a."n", a."since", a."overAt", (SELECT u."name" FROM "User" u WHERE u."id" = a."toldTo" AND u."organizationId" = $2) AS "name" FROM "CoworkerAlert" a WHERE a."organizationId" = $1 ORDER BY a."overAt" IS NOT NULL, a."since" DESC LIMIT 40`, orgId, peopleOf)
  const line = (a: (typeof rows)[number]): AlertView => { const w = wordsOf(a, false); return { kind: a.kind, words: `${w.title}. ${w.body}`, since: a.since, over: a.overAt, told: a.name } }
  const [to] = await q<ToldTo>(`SELECT t."userOrgId", t."userId", u."name" FROM "CoworkerAlertTo" t JOIN "User" u ON u."id" = t."userId" AND u."organizationId" = t."userOrgId" AND u."isActive" WHERE t."organizationId" = $1`, orgId)
  return { to: to ?? null, people: await q(`SELECT "id","name" FROM "User" WHERE "organizationId" = $1 AND "isActive" ORDER BY "name","id" LIMIT 1000`, peopleOf), open: rows.filter((r) => !r.overAt).map(line), before: rows.filter((r) => r.overAt).map(line) }
}
