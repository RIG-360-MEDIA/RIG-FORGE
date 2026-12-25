/** The page's side of calls from outside: who made which address, what came in, and the person's press on what waits. */
import { randomUUID } from 'node:crypto'

import { encryptSecret } from '@/lib/secret-box'

import { newCallKey } from './call-sign'
import { begin, HELD_WORDS, NO_KEY, type CallerRow, type CallRow, type Fit } from './calls'
import type { CoworkerDb, Query } from './db'
import { noHidden } from './letters'
import { coworkerFor } from './mates'
import { mayName } from './model-choice'
import { holdsSecret } from './notes'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { isAdmin } from './staff'
import { MAX_GOAL, mayWorkOn } from './start'

export interface CallerInput { name: string; goal: string; coworkerId: string; /** Empty: the usual one, looked up at each call. */ modelId?: string | null; projectId: string | null; fits: Fit[]; thing: string | null; askMe: boolean }
export type CallerFailure = 'empty' | 'holds-a-secret' | 'no-such-coworker' | 'no-such-model' | 'no-such-project' | 'too-many' | 'no-lock' | 'not-found' | 'not-allowed' | 'too-many-jobs' | 'already-answered' | 'needs-a-new-key' | 'paused-by-an-admin'
export interface CallerView { id: string; name: string; goal: string; person: string; mine: boolean; coworkerId: string; project: string | null; fits: Fit[]; thing: string | null; askMe: boolean; status: CallerRow['status']; path: string; since: Date; today: number; held: number; /** Only an admin can switch it on again. */ pausedByAdmin: boolean; /** Its old key was made void. */ needsKey: boolean }
export interface CallView { id: string; at: Date; state: CallRow['state']; words: string; about: string | null; jobId: string | null; /** Outside text. Null: kept no longer. */ sent: string | null }

const [MOST_OF_ONE, MOST_OF_FIRM, MOST_FITS, SHOWN] = [10, 50, 5, 50]
const FIELD = /^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+){0,5}$/u
const DAY = 86_400_000
const STATE_WORDS: Readonly<Record<CallRow['state'], string>> = { started: 'A job was started.', waits: 'It waits for its turn.', held: 'It waits for you.', 'left-out': 'It did not fit what this address is for, so nothing was started.', dropped: 'It was put aside.' }
const wordsOf = (r: CallRow): string => (r.state === 'held' ? HELD_WORDS[r.why ?? ''] ?? STATE_WORDS.held : r.state === 'waits' && r.why === 'same-thing' ? 'A job about the same thing is still open. This one comes after it.' : STATE_WORDS[r.state])
type Out<T = object> = Promise<({ ok: true } & T) | { ok: false; why: CallerFailure }>
const no = (why: CallerFailure): { ok: false; why: CallerFailure } => ({ ok: false, why })

export class Callers {
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) {}
  private readonly now = (): Date => new Date((this.cfg.now ?? Date.now)())

  /** The person's own. An admin also sees everybody else's, because each is a door into the firm. */
  async list(who: Person): Promise<{ isAdmin: boolean; callers: CallerView[] }> {
    return this.cfg.db.tx(async (q) => {
      const admin = await isAdmin(q, who)
      const rows = await q<CallerRow & { person: string | null; project: string | null; today: number; held: number }>(
        `SELECT c.*, (SELECT u."name" FROM "User" u WHERE u."id" = c."userId" AND u."organizationId" = $1) AS "person", (SELECT p."name" FROM "Project" p WHERE p."id" = c."projectId" AND p."organizationId" = $1) AS "project",
           (SELECT count(*)::int FROM "CoworkerCall" x WHERE x."callerId" = c."id" AND x."at" > $4::timestamptz) AS "today", (SELECT count(*)::int FROM "CoworkerCall" x WHERE x."callerId" = c."id" AND x."state" = 'held') AS "held"
         FROM "CoworkerCaller" c WHERE c."organizationId" = $1 AND c."status" <> 'ended' AND (c."userId" = $2 OR $3::boolean) ORDER BY c."createdAt", c."id"`, who.orgId, who.userId, admin, new Date(this.now().getTime() - DAY).toISOString())
      return { isAdmin: admin, callers: rows.map((r) => ({ id: r.id, name: r.name, goal: r.goal, person: r.person ?? 'Someone who left', mine: r.userId === who.userId, coworkerId: r.coworkerId, project: r.project, fits: r.fits, thing: r.thing, askMe: r.askMe, status: r.status, path: `/api/coworkers/calls/${r.id}`, since: r.createdAt, today: r.today, held: r.held, pausedByAdmin: byAnAdmin(r), needsKey: r.secret === NO_KEY })) }
    })
  }

  /** What came in lately. Only for the person whose jobs it starts: it may hold anything. */
  async calls(who: Person, id: string): Promise<CallView[] | null> {
    return this.cfg.db.tx(async (q) => {
      if (!(await mineOf(q, who, id))) return null
      const rows = await q<CallRow>(`SELECT * FROM "CoworkerCall" WHERE "organizationId" = $1 AND "userId" = $2 AND "callerId" = $3 ORDER BY "state" = 'held' DESC, "no" DESC LIMIT ${SHOWN}`, who.orgId, who.userId, id)
      return rows.map((r) => ({ id: r.id, at: r.at, state: r.state, words: wordsOf(r), about: r.thing, jobId: r.jobId, sent: r.body === null ? null : noHidden(r.body) }))
    })
  }

  /** The key is shown this one time. An admin's own is on at once; anybody else's waits for an admin. */
  async add(who: Person, a: CallerInput): Out<{ id: string; key: string; path: string; status: CallerRow['status'] }> {
    const [name, goal, thing] = [noHidden(a.name).replace(/\s+/g, ' ').trim(), noHidden(a.goal).trim(), a.thing?.trim() || null]
    const fits = a.fits.map((f) => ({ field: f.field.trim(), is: f.is, value: noHidden(f.value).trim() }))
    // Room for the lines Forge adds to it.
    if (name === '' || name.length > 60 || /["\n]/.test(name) || goal === '' || goal.length > MAX_GOAL - 500 || fits.length > MOST_FITS || fits.some((f) => !FIELD.test(f.field) || f.value === '' || f.value.length > 200) || (thing !== null && !FIELD.test(thing))) return no('empty')
    if (holdsSecret(`${name}\n${goal}`)) return no('holds-a-secret')
    const key = newCallKey()
    const secret = encryptSecret(key)
    if (!secret) return no('no-lock')
    return this.cfg.db.tx(async (q) => {
      await q(`SELECT pg_advisory_xact_lock(7234, hashtext($1))::text`, who.orgId)
      if (!(await coworkerFor(q, who, a.coworkerId))) return no('no-such-coworker')
      if (!(await mayName(q, who, a.modelId))) return no('no-such-model')
      if (a.projectId && !(await mayWorkOn(q, who, a.projectId))) return no('no-such-project')
      const [n] = await q<{ mine: number; all: number }>(`SELECT (count(*) FILTER (WHERE "userId" = $2))::int AS "mine", count(*)::int AS "all" FROM "CoworkerCaller" WHERE "organizationId" = $1 AND "status" <> 'ended'`, who.orgId, who.userId)
      if (n!.mine >= MOST_OF_ONE || n!.all >= MOST_OF_FIRM) return no('too-many')
      const [id, status, at] = [randomUUID(), (await isAdmin(q, who)) ? 'on' as const : 'proposed' as const, this.now()]
      await q(
        `INSERT INTO "CoworkerCaller" ("id","organizationId","userId","name","goal","coworkerId","modelId","projectId","fits","thing","askMe","secret","status","acceptedBy","createdAt","changedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11::boolean,$12,$13,$14,$15::timestamptz,$15::timestamptz)`,
        id, who.orgId, who.userId, name, goal, a.coworkerId, a.modelId || null, a.projectId, JSON.stringify(fits), thing, a.askMe, secret, status, status === 'on' ? who.userId : null, at.toISOString())
      await appendRecord(q, { orgId: who.orgId, event: status === 'on' ? 'caller-on' : 'caller-proposed', jobId: null, actorId: who.userId, summary: name }, at)
      return { ok: true as const, id, key, path: `/api/coworkers/calls/${id}`, status }
    })
  }

  /** An admin lets it in. It cannot be changed afterwards, only paused or ended, so what was read is what is on. */
  async accept(who: Person, id: string): Out {
    return this.turn(who, id, async (q, c) => (!(await isAdmin(q, who)) ? 'not-allowed' : c.status !== 'proposed' ? 'already-answered' : { status: 'on', acceptedBy: who.userId, event: 'caller-on' }))
  }
  /** Its own person or an admin. What an admin paused only an admin lifts, and nothing goes on with a key that was made void. */
  async pause(who: Person, id: string, on: boolean): Out {
    return this.turn(who, id, async (q, c) => {
      if (c.status !== (on ? 'paused' : 'on')) return 'already-answered'
      if (!on) return { status: 'paused', event: 'caller-paused', pausedBy: who.userId }
      if (byAnAdmin(c) && !(await isAdmin(q, who))) return 'paused-by-an-admin'
      return c.secret === NO_KEY ? 'needs-a-new-key' : { status: 'on', event: 'caller-on', pausedBy: null }
    })
  }
  /** What still waited is put aside with it. */
  async end(who: Person, id: string): Out {
    return this.turn(who, id, async (q, c) => {
      if (c.status === 'ended') return 'not-found'
      await q(`UPDATE "CoworkerCall" SET "state" = 'dropped', "why" = 'ended' WHERE "callerId" = $1 AND "state" IN ('waits','held')`, c.id)
      return { status: 'ended', event: 'caller-ended' }
    })
  }
  /** The old key stops at once. Only its own person gets the new one. */
  async newKey(who: Person, id: string): Out<{ key: string }> {
    const key = newCallKey()
    const secret = encryptSecret(key)
    if (!secret) return no('no-lock')
    const r = await this.turn(who, id, async (_q, c) => (c.status === 'ended' || c.userId !== who.userId ? 'not-found' : { status: c.status, secret, event: 'caller-new-key' }))
    return r.ok ? { ok: true, key } : r
  }

  /** The person looked at a call that waits and wants the job, or not. */
  async press(who: Person, callId: string, run: boolean): Out<{ jobId: string | null }> {
    return this.cfg.db.tx(async (q) => {
      const [call] = await q<CallRow>(`SELECT * FROM "CoworkerCall" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 FOR UPDATE`, who.orgId, who.userId, callId)
      if (!call) return no('not-found')
      if (call.state !== 'held' && !(call.state === 'waits' && !run)) return no('already-answered')
      if (!run) { await q(`UPDATE "CoworkerCall" SET "state" = 'dropped', "why" = 'by-person' WHERE "id" = $1`, call.id); return { ok: true as const, jobId: null } }
      const [c] = await q<CallerRow>(`SELECT * FROM "CoworkerCaller" WHERE "id" = $1 AND "status" IN ('on','paused')`, call.callerId)
      if (!c) return no('not-found')
      const r = await begin(q, c, call, this.now(), true)
      if ('jobId' in r) return { ok: true as const, jobId: r.jobId }
      // Its turn comes after the job about the same thing.
      return r.why === 'same-thing' || r.why === 'too-many-jobs' ? { ok: true as const, jobId: null } : no(r.why as CallerFailure)
    })
  }

  private async turn(who: Person, id: string, how: (q: Query, c: CallerRow) => Promise<CallerFailure | { status: CallerRow['status']; event: string; acceptedBy?: string; secret?: string; /** Left out: as it was. */ pausedBy?: string | null }>): Out {
    return this.cfg.db.tx(async (q) => {
      // The same lock as a call that comes in: it is either before this or after it.
      await q(`SELECT pg_advisory_xact_lock(7233, hashtext($1))::text`, id)
      const [c] = await q<CallerRow>(`SELECT * FROM "CoworkerCaller" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, who.orgId, id)
      if (!c || (c.userId !== who.userId && !(await isAdmin(q, who)))) return no('not-found')
      const to = await how(q, c)
      if (typeof to === 'string') return no(to)
      const at = this.now()
      await q(`UPDATE "CoworkerCaller" SET "status" = $2, "acceptedBy" = COALESCE($3, "acceptedBy"), "secret" = COALESCE($4, "secret"), "changedAt" = $5::timestamptz, "pausedBy" = CASE WHEN $6::boolean THEN $7 ELSE "pausedBy" END WHERE "id" = $1`, c.id, to.status, to.acceptedBy ?? null, to.secret ?? null, at.toISOString(), to.pausedBy !== undefined, to.pausedBy ?? null)
      await appendRecord(q, { orgId: who.orgId, event: to.event, jobId: null, actorId: who.userId, summary: c.name }, at)
      return { ok: true as const }
    })
  }
}

/** Only its own person and admins can pause it, so anybody else was one. */
const byAnAdmin = (c: CallerRow): boolean => c.status === 'paused' && c.pausedBy !== null && c.pausedBy !== c.userId
const mineOf = async (q: Query, who: Person, id: string): Promise<boolean> => (await q(`SELECT 1 AS x FROM "CoworkerCaller" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, who.orgId, who.userId, id)).length === 1
