/**
 * What a role may not use (S20). An admin closes a coworker or a kind of tools for a role, a person or everyone. It is
 * taken out before the coworker is made, so the model never hears of it, and the gate asks again before every step.
 * A row only takes away. Nothing here can give anybody more than they had.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'
import { COWORKERS, findCoworker, type Coworker } from './people'
import { appendRecord } from './record'
import { isAdmin } from './staff'

/**
 * Kinds of tools as an admin thinks of them. A tool that stands in none of these is needed by every coworker to work at all.
 * One that reads several things stands in each: the morning brief shows emails, so it goes with the emails. Waiting for
 * emails is both: it reads them, and it begins jobs later.
 */
export const TOOL_KINDS: Readonly<Record<string, { name: string; tools: readonly string[] }>> = {
  web: { name: 'Search and read the web', tools: ['web'] },
  files: { name: 'Read and make documents', tools: ['files', 'docs', 'remarks', 'pdf', 'tables'] },
  registers: { name: 'Registers: lists that live on', tools: ['registers'] },
  folder: { name: 'The lasting folder: files that stay from job to job', tools: ['folder'] },
  browser: { name: 'Work in the person’s own Chrome', tools: ['forms', 'page', 'computers'] },
  site: { name: 'Work through websites in Forge’s own browser', tools: ['site', 'recipe'] },
  pc: { name: 'Files on the person’s PC', tools: ['pc', 'undo', 'computers'] },
  apps: { name: 'Programs on the person’s PC', tools: ['apps', 'computers'] },
  projects: { name: 'Projects, tasks, people and tickets', tools: ['projects', 'tasks', 'people', 'tickets', 'day'] },
  chats: { name: 'Forge chats', tools: ['chats'] },
  payments: { name: 'Payments', tools: ['payments'] },
  proposals: { name: 'Fee proposals', tools: ['proposals'] },
  bylaws: { name: 'Bylaws', tools: ['bylaws'] },
  mail: { name: 'Email', tools: ['mail', 'mailbox', 'mailwatch', 'day'] },
  calendar: { name: 'Calendar and contacts', tools: ['calendar', 'contacts', 'day'] },
  drive: { name: 'Google Drive', tools: ['drive'] },
  onedrive: { name: 'OneDrive and SharePoint', tools: ['onedrive'] },
  autodesk: { name: 'Autodesk project files and issues', tools: ['autodesk'] },
  social: { name: 'Social media', tools: ['social'] },
  repeating: { name: 'Repeating and waiting jobs that a coworker makes', tools: ['schedules', 'standing', 'board', 'watch', 'mailwatch'] },
  making: { name: 'New coworkers that a coworker makes', tools: ['coworkers'] },
  added: { name: 'All tools the company connected', tools: ['added'] },
}
/** Without these no coworker can work, so they cannot be closed. */
export const ALWAYS_OPEN: readonly string[] = ['plan', 'results', 'team', 'person', 'memory', 'knowledge', 'library', 'skills', 'pictures', 'math', 'review', 'calls']

const toolOf = (pattern: string): string => pattern.split('.')[0]!
export const closedTools = (without: readonly string[]): Set<string> => new Set(without.flatMap((w) => (w.startsWith('tools:') ? TOOL_KINDS[w.slice(6)]?.tools ?? [] : [])))

/** The same coworker without what is closed. Null: the coworker itself is closed. */
export function less(c: Coworker, without: readonly string[]): Coworker | null {
  if (without.length === 0) return c
  if (without.includes(`coworker:${c.id}`)) return null
  const closed = closedTools(without)
  const open = (p: string): boolean => !closed.has(toolOf(p))
  return { ...c, without, closed: [...closed], tools: c.tools.filter(open), asks: c.asks.filter((a) => !without.includes(`coworker:${a}`)), ...(c.first ? { first: c.first.filter(open) } : {}) }
}

/**
 * What is closed for this person today. Someone whose role cannot be found counts as having every role.
 * `to_jsonb`: a Forge without roles of its own has no such column.
 */
export async function closedFor(q: Query, who: Person): Promise<string[]> {
  const rows = await q<{ what: string }>(
    `SELECT DISTINCT r."what" FROM "CoworkerRight" r LEFT JOIN "User" u ON u."id" = $2 AND u."organizationId" = $1
     WHERE r."organizationId" = $1 AND r."endedAt" IS NULL AND NOT ($2 = ANY(r."except"))
       AND (r."forKind" = 'everyone' OR (r."forKind" = 'person' AND r."forId" = $2) OR (r."forKind" = 'role' AND (u."id" IS NULL OR u."role"::text = r."forId"))
         OR (r."forKind" = 'custom-role' AND (u."id" IS NULL OR u."customRoleId" = r."forId")))
     ORDER BY r."what"`, who.orgId, who.userId)
  return rows.map((r) => r.what)
}

/** The coworker as this job was given it, also when a rule changed since. Null when the coworker itself is closed today. */
export async function asItBegan(q: Query, who: Person, c: Coworker | null, jobId: string): Promise<Coworker | null> {
  if (!c) return null
  const today = await closedFor(q, who)
  if (today.includes(`coworker:${c.id}`)) return null
  const [j] = await q<{ without: string[] }>(`UPDATE "CoworkerJob" SET "without" = COALESCE("without", $4::text[]) WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 RETURNING "without"`, who.orgId, who.userId, jobId, today)
  const own = less(c, j?.without ?? today)
  if (!own || (await q(`SELECT 1 AS x FROM "CoworkerCall" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" = $3`, who.orgId, who.userId, jobId)).length === 0) return own
  // Started by a call: this job alone can read what was sent, and has that open from the start.
  return { ...own, tools: [...own.tools, 'calls.read'], ...(own.first ? { first: ['calls.read', ...own.first] } : {}) }
}

/** May this step still run? Asked by the gate at the request and again after the yes. */
export async function isClosed(q: Query, job: { organizationId: string; userId: string; coworkerId: string }, tool: string): Promise<boolean> {
  const without = await closedFor(q, { orgId: job.organizationId, userId: job.userId })
  return without.includes(`coworker:${job.coworkerId}`) || closedTools(without).has(tool)
}

/** Is there an off switch of the firm, or of RIG for every firm, on this tool, this coworker, this person or everything? */
export async function switchedOff(q: Query, job: { organizationId: string; userId: string; coworkerId: string }, tool: string): Promise<boolean> {
  return (await q(
    `SELECT 1 AS x FROM "CoworkerSwitch" WHERE "organizationId" IN ($1, '*')
       AND ("scope" = 'all' OR ("scope" = 'tool' AND "target" = $2) OR ("scope" = 'coworker' AND "target" = $3) OR ("scope" = 'person' AND "target" = $4)) LIMIT 1`,
    job.organizationId, tool, job.coworkerId, job.userId,
  )).length > 0
}

export type ForWhom = { kind: 'everyone' } | { kind: 'role' | 'custom-role' | 'person'; id: string }
export interface RightAsk { for: ForWhom; what: string; except?: readonly string[] }
export type RightFailure = 'not-allowed' | 'not-found' | 'already-there' | 'too-many'
export interface RightView { id: string; for: string; what: string; except: string[]; since: Date; by: string }
export interface RightsView {
  rules: RightView[]
  things: Array<{ id: string; name: string; kind: 'coworker' | 'tools' | 'added' }>
  roles: Array<{ for: ForWhom; name: string }>
  people: Array<{ id: string; name: string }>
}
const MOST_RULES = 200
const MOST_EXCEPT = 100
const DAY = 86_400_000
const ROLES: Readonly<Record<string, string>> = { EMPLOYEE: 'All employees', ADMIN: 'All admins', SUPER_ADMIN: 'All main admins' }

export class Rights {
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) {}
  private readonly now = (): Date => new Date((this.cfg.now ?? Date.now)())

  /** Null for anyone who is not an admin. */
  async list(who: Person): Promise<RightsView | null> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return null
      const people = await q<{ id: string; name: string }>(`SELECT "id","name" FROM "User" WHERE "organizationId" = $1 AND "isActive" ORDER BY "name","id" LIMIT 2000`, who.orgId)
      const own = await ownRoles(q, who.orgId)
      const things = await thingsOf(q, who.orgId)
      const rows = await q<{ id: string; forKind: string; forId: string | null; what: string; except: string[]; byUserId: string; createdAt: Date }>(`SELECT * FROM "CoworkerRight" WHERE "organizationId" = $1 AND "endedAt" IS NULL ORDER BY "createdAt","id"`, who.orgId)
      const person = (id: string): string => people.find((p) => p.id === id)?.name ?? 'Someone who left'
      const named = (kind: string, id: string | null): string => (kind === 'everyone' ? 'Everyone' : kind === 'role' ? ROLES[id!] ?? 'A role that is gone' : kind === 'person' ? person(id!) : own.find((r) => r.id === id)?.name ?? 'A role that is gone')
      return {
        rules: rows.map((r) => ({ id: r.id, for: named(r.forKind, r.forId), what: things.find((t) => t.id === r.what)?.name ?? 'Something that is gone', except: r.except.map(person), since: r.createdAt, by: person(r.byUserId) })),
        things, people,
        roles: [{ for: { kind: 'everyone' }, name: 'Everyone' }, ...Object.entries(ROLES).map(([id, name]): RightsView['roles'][number] => ({ for: { kind: 'role', id }, name })), ...own.map((r): RightsView['roles'][number] => ({ for: { kind: 'custom-role', id: r.id }, name: r.name }))],
      }
    })
  }

  /** Whom a rule would touch, and who of them used it lately. Nothing is stored. */
  async try(who: Person, ask: RightAsk): Promise<{ ok: true; people: number; used: string[]; words: string } | { ok: false; why: RightFailure }> {
    return this.cfg.db.tx(async (q) => {
      const no = await wrong(q, who, ask)
      if (no) return { ok: false as const, why: no }
      const hit = await q<{ id: string; name: string }>(
        `SELECT u."id", u."name" FROM "User" u WHERE u."organizationId" = $1 AND u."isActive" AND NOT (u."id" = ANY($4::text[])) AND ($2 = 'everyone' OR ($2 = 'person' AND u."id" = $3) OR ($2 = 'role' AND u."role"::text = $3) OR ($2 = 'custom-role' AND u."customRoleId" = $3)) ORDER BY u."name", u."id"`,
        who.orgId, ask.for.kind, idOf(ask.for), [...(ask.except ?? [])])
      const [kind, id] = [ask.what.split(':')[0]!, ask.what.slice(ask.what.indexOf(':') + 1)]
      const used = await q<{ userId: string }>(
        `SELECT DISTINCT j."userId" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = $1 AND j."id" = a."jobId" WHERE a."organizationId" = $1 AND j."userId" = ANY($2::text[]) AND a."createdAt" > $3::timestamptz
           AND (($4 = 'coworker' AND j."coworkerId" = $5) OR ($4 = 'tools' AND a."tool" = ANY($6::text[])) OR ($4 = 'added' AND a."tool" = 'added' AND a."args"->'tool'->>'id' = $5))`,
        who.orgId, hit.map((h) => h.id), new Date(this.now().getTime() - 30 * DAY).toISOString(), kind, id, [...closedTools([ask.what])])
      const names = hit.filter((h) => used.some((u) => u.userId === h.id)).map((h) => h.name)
      return { ok: true as const, people: hit.length, used: names.slice(0, 20), words: `This is for ${hit.length} ${hit.length === 1 ? 'person' : 'people'}. ${names.length === 0 ? 'None of them used it in the last 30 days.' : `${names.length} of them used it in the last 30 days.`}` }
    })
  }

  async add(who: Person, ask: RightAsk): Promise<{ ok: true; id: string } | { ok: false; why: RightFailure }> {
    return this.cfg.db.tx(async (q) => {
      await q(`SELECT pg_advisory_xact_lock(7263, hashtext($1))::text`, who.orgId)
      const no = await wrong(q, who, ask)
      if (no) return { ok: false as const, why: no }
      const [n] = await q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerRight" WHERE "organizationId" = $1 AND "endedAt" IS NULL`, who.orgId)
      if ((n?.n ?? 0) >= MOST_RULES) return { ok: false as const, why: 'too-many' as const }
      const [made] = await q<{ id: string }>(
        `INSERT INTO "CoworkerRight" ("id","organizationId","forKind","forId","what","except","byUserId","createdAt") VALUES ($1,$2,$3,$4,$5,$6::text[],$7,$8::timestamptz) ON CONFLICT DO NOTHING RETURNING "id"`,
        randomUUID(), who.orgId, ask.for.kind, idOf(ask.for), ask.what, [...new Set(ask.except ?? [])], who.userId, this.now().toISOString())
      if (!made) return { ok: false as const, why: 'already-there' as const }
      await appendRecord(q, { orgId: who.orgId, event: 'right-closed', jobId: null, actorId: who.userId, summary: `${ask.what} for ${ask.for.kind}${ask.for.kind === 'role' ? ` ${ask.for.id}` : ''}, not for ${new Set(ask.except ?? []).size} people` }, this.now())
      return { ok: true as const, id: made.id }
    })
  }

  async end(who: Person, id: string): Promise<{ ok: true } | { ok: false; why: RightFailure }> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return { ok: false as const, why: 'not-allowed' as const }
      const [gone] = await q<{ what: string; forKind: string }>(`UPDATE "CoworkerRight" SET "endedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "endedAt" IS NULL RETURNING "what","forKind"`, who.orgId, id, this.now().toISOString())
      if (!gone) return { ok: false as const, why: 'not-found' as const }
      await appendRecord(q, { orgId: who.orgId, event: 'right-opened', jobId: null, actorId: who.userId, summary: `${gone.what} for ${gone.forKind}` }, this.now())
      return { ok: true as const }
    })
  }
}

const idOf = (f: ForWhom): string | null => (f.kind === 'everyone' ? null : f.id)
/** A firm without roles of its own has no such table. */
async function ownRoles(q: Query, orgId: string): Promise<Array<{ id: string; name: string }>> {
  const [t] = await q<{ there: boolean }>(`SELECT to_regclass('"CustomRole"') IS NOT NULL AS "there"`)
  return t?.there ? q(`SELECT DISTINCT r."id", r."name" AS "name" FROM "CustomRole" r JOIN "User" u ON u."customRoleId" = r."id" AND u."organizationId" = $1 ORDER BY 2, 1`, orgId) : []
}
async function thingsOf(q: Query, orgId: string): Promise<RightsView['things']> {
  const added = await q<{ id: string; name: string }>(`SELECT "id","name" FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "kind" <> 'social' ORDER BY "name","id"`, orgId)
  return [
    // The first one takes every order that names nobody, so closing it would close everything.
    ...COWORKERS.filter((c) => c.id !== 'w01').map((c) => ({ id: `coworker:${c.id}`, name: `The coworker ${c.name}`, kind: 'coworker' as const })),
    ...Object.entries(TOOL_KINDS).map(([id, t]) => ({ id: `tools:${id}`, name: t.name, kind: 'tools' as const })), ...added.map((p) => ({ id: `added:${p.id}`, name: `The connected tool ${p.name}`, kind: 'added' as const })),
  ]
}
async function wrong(q: Query, who: Person, ask: RightAsk): Promise<RightFailure | null> {
  if (!(await isAdmin(q, who))) return 'not-allowed'
  const except = [...new Set(ask.except ?? [])]
  if (except.length > MOST_EXCEPT) return 'too-many'
  if (ask.what.startsWith('coworker:') ? ask.what === 'coworker:w01' || !findCoworker(ask.what.slice(9)) : !(await thingsOf(q, who.orgId)).some((t) => t.id === ask.what)) return 'not-found'
  if (ask.for.kind === 'role' && !Object.hasOwn(ROLES, ask.for.id)) return 'not-found'
  if (ask.for.kind === 'custom-role' && !(await ownRoles(q, who.orgId)).some((r) => r.id === idOf(ask.for))) return 'not-found'
  const named = [...except, ...(ask.for.kind === 'person' ? [ask.for.id] : [])]
  const here = await q<{ id: string }>(`SELECT "id" FROM "User" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) AND "isActive"`, who.orgId, named)
  return named.every((n) => here.some((h) => h.id === n)) ? null : 'not-found'
}
