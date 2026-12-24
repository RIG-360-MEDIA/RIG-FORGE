/**
 * Coworkers people make themselves (W12, F17). Its maker picks from groups of tools; it works as its maker, through the
 * same gate, so it can never do more than they can. Only its maker can see or use it.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { noHidden } from './letters'
import { holdsSecret } from './notes'
import type { Person } from './passkeys'
import { asHelper, findCoworker, HEAD_ID, nameOf, WORKING, type Coworker } from './people'
import { appendRecord } from './record'
import { asItBegan, closedFor, less } from './rights'

/** What can be given. Payments, asking other coworkers and making new coworkers are not on the list. */
export const GROUPS = [
  { id: 'web', name: 'Search and read the web', tools: ['web.*'] },
  { id: 'files', name: 'Read and make documents', tools: ['files.*', 'docs.*', 'pdf.*', 'tables.*'] },
  { id: 'registers', name: 'Registers: lists that live on', tools: ['registers.*'] },
  { id: 'browser', name: 'Fill in forms in your browser', tools: ['forms.*', 'page.read', 'computers.*'] },
  { id: 'pc', name: 'Files on your PC', tools: ['pc.*', 'undo.*', 'computers.*'] },
  { id: 'apps', name: 'Programs on your PC', tools: ['apps.*', 'undo.*', 'computers.*'] },
  { id: 'projects', name: 'Projects, tasks and chats', tools: ['projects.*', 'tasks.*', 'people.list', 'tickets.*', 'chats.*'] },
  { id: 'bylaws', name: 'Bylaws', tools: ['bylaws.search'] },
  { id: 'google', name: 'Email, calendar and Drive', tools: ['mail.*', 'mailbox.*', 'day.*', 'mailwatch.*', 'calendar.*', 'contacts.search', 'drive.*'] },
  { id: 'social', name: 'Social media', tools: ['social.*'] },
  { id: 'added', name: 'Tools your company added', tools: ['added.*'] },
] as const
export type GroupId = (typeof GROUPS)[number]['id']
const ALWAYS = ['pictures.*', 'memory.*', 'knowledge.*', 'skills.*', 'library.*', 'schedules.*', 'math.sum', ...WORKING]
export const MAX_MATES = 30

export interface MateView { id: string; name: string; does: string; instructions: string; tools: GroupId[]; /** Ready to be started by the person, until this coworker had its first job. */ firstTask?: string | null }
export interface MateInput { name: string; does: string; instructions: string; tools: readonly string[]; firstTask?: string | null }
export type MateFailure = 'empty' | 'holds-a-secret' | 'name-taken' | 'too-many-coworkers' | 'not-found'
export type MateResult = { ok: true; id: string } | { ok: false; why: MateFailure }

const tidy = (s: string): string => noHidden(s.normalize('NFC'), ' ').replace(/[\t\r]/g, ' ').trim()
const groupsOf = (ids: readonly string[]): Array<(typeof GROUPS)[number]> => GROUPS.filter((g) => ids.includes(g.id))

function toCoworker(m: MateView): Coworker {
  return { id: m.id, name: m.name, does: m.does, instructions: `You are ${m.name}. ${m.does}\n${m.instructions}`, tools: [...new Set([...ALWAYS, ...groupsOf(m.tools).flatMap((g) => [...g.tools])])], asks: [] }
}

/** Any coworker this person may use: Forge's, or one they made. Without what an admin closed for them. */
export async function coworkerFor(q: Query, who: Person, id: string): Promise<Coworker | null> {
  const c = await anyCoworker(q, who, id)
  return c && less(c, await closedFor(q, who))
}
async function anyCoworker(q: Query, who: Person, id: string): Promise<Coworker | null> {
  if (!id.startsWith('own-')) return findCoworker(id)
  const [m] = await q<MateView>(`SELECT * FROM "CoworkerMate" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "removedAt" IS NULL`, who.orgId, who.userId, id)
  return m ? toCoworker(m) : null
}
/** Names for the screen, removed ones too, so old jobs still say who did them. */
export async function namesFor(q: Query, orgId: string): Promise<(id: string) => string> {
  const rows = await q<{ id: string; name: string }>(`SELECT "id","name" FROM "CoworkerMate" WHERE "organizationId" = $1`, orgId)
  const own = new Map(rows.map((r) => [r.id, r.name]))
  return (id) => own.get(id) ?? nameOf(id)
}

export class Mates {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  list(who: Person): Promise<MateView[]> {
    return this.cfg.db.tx((q) => q<MateView>(`SELECT "id","name","does","instructions","tools",(CASE WHEN EXISTS (SELECT 1 FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."userId" = $2 AND j."coworkerId" = "CoworkerMate"."id") THEN NULL ELSE "firstTask" END) AS "firstTask" FROM "CoworkerMate" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL ORDER BY "createdAt"`, who.orgId, who.userId))
  }
  find(who: Person, id: string): Promise<Coworker | null> { return this.cfg.db.tx((q) => coworkerFor(q, who, id)) }
  /** For a job: what was closed when it began stays the same when it is read again from its start. */
  inJob(who: Person, id: string, jobId: string): Promise<Coworker | null> {
    return this.cfg.db.tx(async (q) => {
      const c = await asItBegan(q, who, await anyCoworker(q, who, id), jobId)
      if (!c) return null
      const [job] = await q<{ parentJobId: string | null }>(`SELECT "parentJobId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, who.orgId, who.userId, jobId)
      if (job?.parentJobId) return asHelper(c)
      if (id !== HEAD_ID) return c
      // The head may give work to the coworkers this person made, too.
      const others = (await q<MateView>(`SELECT * FROM "CoworkerMate" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL ORDER BY "createdAt","id" LIMIT ${MAX_MATES}`, who.orgId, who.userId)).map(toCoworker)
      return { ...c, others, asks: [...c.asks, ...others.map((o) => o.id)] }
    })
  }

  /** Makes one, or changes one when `id` is given. */
  async save(who: Person, a: MateInput, id: string | null = null): Promise<MateResult> {
    const [name, does, instructions] = [tidy(a.name).replace(/\s+/g, ' '), tidy(a.does).replace(/\s+/g, ' ').replace(/\.$/, ''), tidy(a.instructions)]
    if (name === '' || does === '' || instructions === '' || name.length > 40 || does.length > 160 || instructions.length > 6000 || a.tools.some((t) => !GROUPS.some((g) => g.id === t))) return { ok: false, why: 'empty' }
    const first = tidy(a.firstTask ?? '')
    if (first.length > 2000) return { ok: false, why: 'empty' }
    if (holdsSecret(`${name}\n${does}\n${instructions}\n${first}`)) return { ok: false, why: 'holds-a-secret' }
    return this.cfg.db.tx(async (q): Promise<MateResult> => {
      await q(`SELECT pg_advisory_xact_lock(7211, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
      const mine = await q<{ id: string; name: string }>(`SELECT "id","name" FROM "CoworkerMate" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL`, who.orgId, who.userId)
      if (id !== null && !mine.some((m) => m.id === id)) return { ok: false, why: 'not-found' }
      if (nameTaken(name) || mine.some((m) => m.id !== id && m.name.toLowerCase() === name.toLowerCase())) return { ok: false, why: 'name-taken' }
      if (id === null && mine.length >= MAX_MATES) return { ok: false, why: 'too-many-coworkers' }
      const now = new Date(this.now())
      const key = id ?? `own-${randomUUID()}`
      await q(
        `INSERT INTO "CoworkerMate" ("id","organizationId","userId","name","does","instructions","tools","createdAt","changedAt") VALUES ($1,$2,$3,$4,$5,$6,$7::text[],$8::timestamptz,$8::timestamptz)
         ON CONFLICT ("id") DO UPDATE SET "name" = $4, "does" = $5, "instructions" = $6, "tools" = $7::text[], "changedAt" = $8::timestamptz WHERE "CoworkerMate"."organizationId" = $2 AND "CoworkerMate"."userId" = $3`,
        key, who.orgId, who.userId, name, does, instructions, [...new Set(a.tools)], now.toISOString(),
      )
      // Only kept. The person starts it.
      if (first) await q(`UPDATE "CoworkerMate" SET "firstTask" = $4 WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, who.orgId, who.userId, key, first)
      await appendRecord(q, { orgId: who.orgId, event: id ? 'coworker-changed' : 'coworker-made', jobId: null, actorId: who.userId, summary: `${name}: ${[...new Set(a.tools)].join(', ')}` }, now)
      return { ok: true, id: key }
    })
  }

  /** Its repeating jobs stop with it. Jobs already done stay readable. */
  async remove(who: Person, id: string): Promise<boolean> {
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const [m] = await q<{ name: string }>(`UPDATE "CoworkerMate" SET "removedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "removedAt" IS NULL RETURNING "name"`, who.orgId, who.userId, id, now.toISOString())
      if (!m) return false
      await q(`UPDATE "CoworkerSchedule" SET "status" = 'paused', "statusReason" = 'no-such-coworker' WHERE "organizationId" = $1 AND "userId" = $2 AND "coworkerId" = $3 AND "status" = 'on'`, who.orgId, who.userId, id)
      await appendRecord(q, { orgId: who.orgId, event: 'coworker-removed', jobId: null, actorId: who.userId, summary: m.name }, now)
      return true
    })
  }
}

/** A made coworker called "Head" could be mistaken for the real one. */
const nameTaken = (name: string): boolean => FORGE_NAMES.has(name.toLowerCase())
const FORGE_NAMES = new Set(['w01', 'w02', 'w03', 'w04', 'w05', 'w06', 'w07', 'w08', 'w09', 'w10', 'w11'].map((id) => nameOf(id).toLowerCase()))
