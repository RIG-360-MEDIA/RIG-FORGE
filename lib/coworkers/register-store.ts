/**
 * Registers: lists that live on over many jobs and months. One belongs to a person, to a project or to the firm. Who may
 * see or change one is decided here and nowhere else, and the firm stands in every query.
 */
import { randomUUID } from 'node:crypto'

import type { Query } from './db'
import { labelRank, LABELS, type Label } from './labels'
import { holdsFast, onHold } from './keep'
import { note } from './notify'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { careOf } from './register-care'
import { plainName, type Column } from './register-values'
import { isAdmin } from './staff'
import { hasBell } from './take-away'
import { NotDoneError } from './tools'

export const MOST_REGISTERS = 20
export const MOST_COLUMNS = 60
export const MOST_ROWS = 20_000

export type Scope = 'me' | 'project' | 'firm'
export interface Register { id: string; organizationId: string; userId: string; scope: Scope; projectId: string | null; name: string; state: 'asked' | 'in-use'; columns: Column[]; label: number; nextNo: number; usedBy: string[]; changedAt: Date; projectName: string | null; /** Made by a job that had read text from outside: its name and columns may hold somebody else's words. */ outside: boolean }
export interface RegisterLine extends Register { open: number; closed: number; mayDelete: boolean }
/** Who does it: a person on the page, or a coworker in a job for them. */
export interface By { userId: string; coworkerId: string | null; jobId: string | null; stepId: string }

const ADMIN = `EXISTS (SELECT 1 FROM "User" u WHERE u."id" = $2 AND u."organizationId" = $1 AND u."isActive" AND u."role"::text IN ('ADMIN','SUPER_ADMIN'))`
/** With this project: its people, who leads it, and admins. `x`: where its number stands. */
const WITH_PROJECT = (x: string): string => `EXISTS (SELECT 1 FROM "Project" p JOIN "User" u ON u."id" = $2 AND u."organizationId" = $1 AND u."isActive" WHERE p."id" = ${x} AND p."organizationId" = $1
    AND (u."role"::text IN ('ADMIN','SUPER_ADMIN') OR p."leadId" = $2 OR EXISTS (SELECT 1 FROM "ProjectMember" m WHERE m."projectId" = p."id" AND m."userId" = $2)))`
export const isWithProject = async (q: Query, who: Person, projectId: string): Promise<boolean> => (await q(`SELECT 1 AS x WHERE ${WITH_PROJECT('$3')}`, who.orgId, who.userId, projectId)).length > 0
/** What this person may read, and with a yes also change. `$1` firm, `$2` person. */
const MINE = `r."organizationId" = $1 AND ((r."scope" = 'me' AND r."userId" = $2) OR (r."scope" = 'firm' AND (r."state" = 'in-use' OR r."userId" = $2 OR ${ADMIN})) OR (r."scope" = 'project' AND ${WITH_PROJECT('r."projectId"')}))`
/** One's own; a project's by who leads it or made it; the firm's by an admin. */
const MAY_DELETE = `(r."scope" = 'me' OR ${ADMIN} OR (r."scope" = 'project' AND (r."userId" = $2 OR EXISTS (SELECT 1 FROM "Project" l WHERE l."id" = r."projectId" AND l."organizationId" = $1 AND l."leadId" = $2))) OR (r."state" = 'asked' AND r."userId" = $2))`
const WHOLE = `r.*, (SELECT p."name" FROM "Project" p WHERE p."id" = r."projectId" AND p."organizationId" = $1) AS "projectName"`

export const whose = (r: Pick<Register, 'scope' | 'projectName'>): string => (r.scope === 'me' ? 'yours' : r.scope === 'firm' ? 'the firm’s' : `of the project ${r.projectName ?? ''}`.trim())
/** The firm's and a project's are work, unless something private was written in with a yes. */
export const labelOf = (r: Pick<Register, 'scope' | 'label'>): Label => (r.scope === 'me' ? 'private' : LABELS[Math.max(r.label, labelRank('work'))] ?? 'private')

export async function registersOf(q: Query, who: Person): Promise<RegisterLine[]> {
  return q<RegisterLine>(
    `SELECT ${WHOLE}, ${MAY_DELETE} AS "mayDelete", COALESCE(n."open", 0)::int AS "open", COALESCE(n."closed", 0)::int AS "closed" FROM "CoworkerRegister" r
     LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE x."state" = 'open') AS "open", count(*) FILTER (WHERE x."state" = 'closed') AS "closed" FROM "CoworkerRegisterRow" x WHERE x."organizationId" = $1 AND x."registerId" = r."id") n ON true
     WHERE ${MINE} ORDER BY r."changedAt" DESC, r."id" LIMIT 200`, who.orgId, who.userId)
}

const listed = (rs: readonly Register[]): string => rs.map((r) => `"${r.name}" (${whose(r)}, id ${r.id})`).join(', ')
/**
 * The register somebody means: by its id or its name. `only`: the kinds this step may touch. `first`: of two with one name, that kind. Before something is changed the
 * name must be right, and the register is held until the step has ended, so that two jobs come one after the other.
 */
export async function findRegister(q: Query, who: Person, ref: string, o: { change?: boolean; only?: readonly Scope[]; first?: Scope } = {}): Promise<Register> {
  const key = plainName(ref)
  const same = await q<Register>(`SELECT ${WHOLE} FROM "CoworkerRegister" r WHERE ${MINE} AND (r."id" = $3 OR r."nameKey" = $4) ORDER BY r."id" LIMIT 50`, who.orgId, who.userId, ref.trim(), key)
  const byId = same.filter((r) => r.id === ref.trim())
  const all = (byId.length > 0 ? byId : same).filter((r) => !o.only || o.only.includes(r.scope))
  const fit = all.some((r) => r.scope === o.first) ? all.filter((r) => r.scope === o.first) : all
  const near = same.length > 0 || key === '' ? [] : await q<Register>(`SELECT ${WHOLE} FROM "CoworkerRegister" r WHERE ${MINE} AND strpos(r."nameKey", $3) > 0 ORDER BY r."changedAt" DESC, r."id" LIMIT 6`, who.orgId, who.userId, key)
  if (fit.length > 1) throw new NotDoneError(`more than one register has this name: ${listed(fit)}. Say which one by its id`)
  if (fit.length === 0 && same.length > 0) throw new NotDoneError(`this register is ${whose(same[0]!)}: ${same[0]!.scope === 'me' ? 'use registers__put for it' : 'use registers__putshared for it; the person is asked first'}`)
  const r = fit[0] ?? (!o.change && near.length === 1 ? near[0] : undefined)
  if (!r) throw new NotDoneError(`there is no register "${ref.slice(0, 80)}". ${near.length > 0 ? `Near to it: ${listed(near)}` : 'See registers__list, or make one'}`)
  if (!o.change) return r
  // Asked again under the lock: it may have been deleted while this waited.
  const [held] = await q<Register>(`SELECT ${WHOLE} FROM "CoworkerRegister" r WHERE ${MINE} AND r."id" = $3 FOR UPDATE OF r`, who.orgId, who.userId, r.id)
  if (!held) throw new NotDoneError('this register is not there any more')
  return held
}

export interface NewRegister { name: string; columns: readonly Column[]; scope: Scope; projectId?: string | null }
/** What is wrong with the columns, in plain words. */
export function columnTrouble(columns: readonly Column[]): string | null {
  if (columns.length === 0) return 'a register needs at least one column'
  if (columns.length > MOST_COLUMNS) return `a register has at most ${MOST_COLUMNS} columns; these are ${columns.length}`
  const names = columns.map((c) => plainName(c.name))
  if (names.includes('')) return 'every column needs a name'
  const twice = columns.find((_, k) => names.indexOf(names[k]!) !== k)
  if (twice) return `two columns are called "${twice.name}"`
  const keys = columns.filter((c) => c.key).length
  return keys < 1 || keys > 2 ? 'one or two columns must be the key, such as the tender number: by it a row is known again' : null
}

/** Makes one, or says that this name stands there already: a job that comes again finds it. */
export async function makeRegister(q: Query, who: Person, a: NewRegister, by: By, now: Date): Promise<{ register: Register; made: boolean }> {
  const trouble = columnTrouble(a.columns)
  if (trouble) throw new NotDoneError(trouble)
  const nameKey = plainName(a.name)
  if (nameKey === '') throw new NotDoneError('a register needs a name')
  const project = a.scope === 'project' ? a.projectId ?? null : null
  if (a.scope === 'project' && (project === null || !(await isWithProject(q, who, project)))) throw new NotDoneError('no such project, or you are not with it')
  const owner = a.scope === 'me' ? who.userId : project ?? 'firm'
  // Two jobs that make the same one at the same moment: the second finds it.
  await q(`SELECT pg_advisory_xact_lock(7295, hashtext($1))::text`, `${who.orgId} ${a.scope} ${owner}`)
  const had = await q<Register & { nameKey: string }>(`SELECT ${WHOLE} FROM "CoworkerRegister" r WHERE r."organizationId" = $1 AND r."scope" = $2 AND r."owner" = $3`, who.orgId, a.scope, owner)
  const there = had.find((r) => r.nameKey === nameKey)
  if (there) {
    if (there.state === 'asked' && there.userId !== who.userId && !(await isAdmin(q, who))) throw new NotDoneError('somebody has asked for this register already; an admin has not agreed to it yet')
    return { register: await usedByJob(q, there, by.jobId), made: false }
  }
  if (had.length >= MOST_REGISTERS) throw new NotDoneError(`there are ${had.length} registers here already, and ${MOST_REGISTERS} is the most. Use one that is there, or the person deletes one first`)
  const state = a.scope === 'firm' && !(await isAdmin(q, who)) ? 'asked' : 'in-use'
  const columns = a.columns.map((c) => ({ name: c.name.trim(), kind: c.kind, key: c.key }))
  const id = randomUUID()
  await q(
    `INSERT INTO "CoworkerRegister" ("id","organizationId","userId","scope","projectId","owner","name","nameKey","state","columns","label","coworkerId","jobId","createdAt","changedAt","outside") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::smallint,$12,$13,$14::timestamptz,$14::timestamptz,$15::boolean)`,
    id, who.orgId, who.userId, a.scope, project, owner, a.name.trim(), nameKey, state, JSON.stringify(columns), a.scope === 'me' ? labelRank('private') : labelRank('work'), by.coworkerId, by.jobId, now.toISOString(), by.jobId !== null && (await careOf(q, who.orgId, by.jobId)).outside)
  if (a.scope !== 'me') await appendRecord(q, { orgId: who.orgId, event: 'register-made', jobId: by.jobId, actorId: who.userId, summary: `${a.scope}: ${a.name.trim()}` }, now)
  if (state === 'asked') await tellAdmins(q, who, id, a.name.trim(), now)
  const [r] = await q<Register>(`SELECT ${WHOLE} FROM "CoworkerRegister" r WHERE r."organizationId" = $1 AND r."id" = $2`, who.orgId, id)
  return { register: await usedByJob(q, r!, by.jobId), made: true }
}

/** The repeating job this step belongs to is noted with the register, so that its next turn is told of it. */
export async function usedByJob(q: Query, r: Register, jobId: string | null): Promise<Register> {
  if (jobId === null) return r
  const [root] = await q<{ scheduleId: string | null }>(
    `WITH RECURSIVE up AS (SELECT "id","parentJobId","scheduleId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT p."id", p."parentJobId", p."scheduleId" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1) SELECT "scheduleId" FROM up WHERE "parentJobId" IS NULL`, r.organizationId, jobId)
  const s = root?.scheduleId ?? null
  if (s === null || r.usedBy.includes(s)) return r
  await q(`UPDATE "CoworkerRegister" SET "usedBy" = ("usedBy" || $3::text)[GREATEST(1, cardinality("usedBy") - 48):] WHERE "organizationId" = $1 AND "id" = $2 AND NOT $3 = ANY("usedBy")`, r.organizationId, r.id, s)
  return { ...r, usedBy: [...r.usedBy, s] }
}

export const registerLink = (id: string): string => `/dashboard/coworkers?register=${encodeURIComponent(id)}`
async function tellAdmins(q: Query, who: Person, id: string, name: string, now: Date): Promise<void> {
  if (!(await hasBell(q))) return
  for (const a of await q<{ id: string }>(`SELECT "id" FROM "User" WHERE "organizationId" = $1 AND "isActive" AND "role"::text IN ('ADMIN','SUPER_ADMIN') ORDER BY "id" LIMIT 20`, who.orgId)) {
    await note(q, { orgId: who.orgId, userId: a.id }, 'ADMIN_MESSAGE', 'A register for the whole firm', `"${name.slice(0, 80)}": shall everybody in the firm see and use it?`, registerLink(id), now)
  }
}
/** An admin agrees that the whole firm uses it. */
export async function acceptRegister(q: Query, who: Person, id: string, now: Date): Promise<boolean> {
  const [r] = await q<{ name: string }>(`UPDATE "CoworkerRegister" r SET "state" = 'in-use' WHERE r."organizationId" = $1 AND r."id" = $3 AND r."scope" = 'firm' AND r."state" = 'asked' AND ${ADMIN} RETURNING r."name"`, who.orgId, who.userId, id)
  if (!r) return false
  await appendRecord(q, { orgId: who.orgId, event: 'register-in-use', jobId: null, actorId: who.userId, summary: `firm: ${r.name}` }, now)
  return true
}
/** Everybody whose words stand in it, in a row or in what stood there before. `rowId`: in this row alone. */
export async function writersOf(q: Query, orgId: string, registerId: string, rowId: string | null = null): Promise<string[]> {
  const found = await q<{ userId: string }>(
    `SELECT "byUserId" AS "userId" FROM "CoworkerRegisterChange" WHERE "organizationId" = $1 AND "registerId" = $2 AND ($3::text IS NULL OR "rowId" = $3)
     UNION SELECT x."userId" FROM "CoworkerRegisterRow" r CROSS JOIN LATERAL (VALUES (r."byUserId"), (r."changedByUserId")) AS x("userId") WHERE r."organizationId" = $1 AND r."registerId" = $2 AND ($3::text IS NULL OR r."id" = $3)`, orgId, registerId, rowId)
  return found.map((f) => f.userId)
}
/** With all its rows and their old values. Not while something of anybody who wrote in it, or of the firm, is kept on purpose. */
export async function deleteRegister(q: Query, who: Person, id: string, now: Date): Promise<'done' | 'not-found' | 'not-allowed' | 'needs-senior' | 'on-hold'> {
  await holdsFast(q, who.orgId)
  const [r] = await q<Register & { may: boolean }>(`SELECT r.*, ${MAY_DELETE} AS "may" FROM "CoworkerRegister" r WHERE ${MINE} AND r."id" = $3 FOR UPDATE OF r`, who.orgId, who.userId, id)
  if (!r) return 'not-found'
  if (!r.may) return 'not-allowed'
  // Deleting all of it changes more than any row does.
  if (await needsSenior(q, who, r, now)) return 'needs-senior'
  // The same as for one row: what somebody wrote is kept with them, also where it is an older value by now.
  for (const userId of new Set([who.userId, r.userId, ...(await writersOf(q, who.orgId, id))])) if (await onHold(q, who.orgId, { userId })) return 'on-hold'
  await q(`DELETE FROM "CoworkerRegister" WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id)
  await appendRecord(q, { orgId: who.orgId, event: 'register-deleted', jobId: null, actorId: who.userId, summary: r.scope === 'me' ? 'own register' : `${r.scope}: ${r.name}` }, now)
  return 'done'
}

/** Where a senior must agree to what a coworker writes into a shared register, writing it by hand is no way round that, nor is deleting it. */
export async function needsSenior(q: Query, who: Person, r: Pick<Register, 'scope'>, now: Date): Promise<boolean> {
  if (r.scope === 'me') return false
  return (await q(
    `SELECT 1 AS x FROM "CoworkerRule" WHERE "organizationId" = $1 AND "kind" = 'senior' AND "tool" = 'registers' AND "action" = 'putshared' AND ("userId" IS NULL OR "userId" = $2) AND "seniorUserId" IS DISTINCT FROM $2
       AND "revokedAt" IS NULL AND ("expiresAt" IS NULL OR "expiresAt" > $3::timestamptz) LIMIT 1`, who.orgId, who.userId, now.toISOString())).length > 0
}
