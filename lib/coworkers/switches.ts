/**
 * The big stop: all coworkers of the firm, one coworker, one tool, one model, or all jobs of one person. The gate and the model door obey the switch by
 * themselves; here it is set and lifted, and open work is ended so nothing hangs. Off is quick, for any admin. On again
 * needs an admin and their fingerprint, face or PIN, for exactly the switch that was shown.
 */
import type { Approvals, StepUpAnswer } from './approvals'
import { sha256Hex, canonicalJson } from './canonical'
import { addMessage } from './chat'
import type { CoworkerDb, Query } from './db'
import { wipePictures } from './files'
import { namesFor } from './mates'
import type { Person } from './passkeys'
import { COWORKERS } from './people'
import { appendRecord } from './record'
import { isAdmin } from './staff'
import { giveBack, stopJob, stopTree } from './stop'
import { FINISHED, wake } from './wake'

/** A model is stored as the tool `model:<id>`: the model door has always looked for that. */
export type SwitchScope = 'all' | 'coworker' | 'tool' | 'person'
/** `ours`: set by this firm, so its admins can lift it. Otherwise RIG set it for every firm. */
export interface SwitchView { scope: SwitchScope; target: string; name: string; by: string; at: Date; ours: boolean; hash: string }
export type SwitchFailure = 'not-allowed' | 'not-found' | 'check-failed' | 'content-changed'
export type SwitchResult = { ok: true; stopped: number } | { ok: false; why: SwitchFailure }

/** The tools an admin can turn off, in plain words. What keeps a coworker's own work in order is not in the list. */
export const TOOL_NAMES: Readonly<Record<string, string>> = {
  web: 'Web pages and search', page: 'Reading the open page', forms: 'Web forms', mail: 'Email', calendar: 'Calendar', contacts: 'Contacts', drive: 'Google Drive', onedrive: 'OneDrive and SharePoint', autodesk: 'Autodesk project files', social: 'Social media', pc: 'Folders on PCs', apps: 'Programs on PCs',
  files: 'Files in a job', docs: 'Making documents', pdf: 'Work on PDFs', pictures: 'Looking at pictures', projects: 'Projects', tasks: 'Tasks', people: 'List of people', tickets: 'Tickets', chats: 'Forge messages', proposals: 'Proposals', payments: 'Payments', bylaws: 'Bylaws',
  memory: 'What they remember', knowledge: 'Company knowledge', skills: 'Skills', schedules: 'Repeating jobs', coworkers: 'Making new coworkers', team: 'Asking each other', added: 'Tools your company added', math: 'Sums',
}
const RIG = '*'
interface Row { organizationId: string; scope: SwitchScope; target: string; offBy: string; offAt: Date; byName: string | null; targetName: string | null }
const hashOf = (r: Row): string => sha256Hex(canonicalJson({ v: 1, org: r.organizationId, scope: r.scope, target: r.target, offBy: r.offBy, offAt: r.offAt.toISOString() }))
/** What a device check is bound to: this switch, as it was set. */
export const shownSwitch = (s: { scope: SwitchScope; target: string; hash: string }): { id: string; hash: string } => ({ id: `switch:${s.scope}:${s.target}`, hash: s.hash })

const rowsOf = (q: Query, orgId: string): Promise<Row[]> => q<Row>(
  `SELECT s.*, (SELECT u."name" FROM "User" u WHERE u."id" = s."offBy" AND u."organizationId" = $1) AS "byName",
     CASE WHEN s."scope" = 'person' THEN (SELECT u."name" FROM "User" u WHERE u."id" = s."target" AND u."organizationId" = $1) WHEN s."target" LIKE 'model:%' THEN (SELECT m."name" FROM "CoworkerModel" m WHERE m."organizationId" IN ($1, '*') AND 'model:' || m."id" = s."target" LIMIT 1) END AS "targetName" FROM "CoworkerSwitch" s WHERE s."organizationId" IN ($1, '*') ORDER BY s."scope" = 'all' DESC, s."offAt", s."target"`, orgId)

/** Everything that is off, for the machine and for admins. */
export async function switchesOf(q: Query, orgId: string): Promise<SwitchView[]> {
  const rows = await rowsOf(q, orgId)
  if (rows.length === 0) return []
  const nameOf = await namesFor(q, orgId)
  return rows.map((r) => ({
    scope: r.scope, target: r.target, at: r.offAt, ours: r.organizationId !== RIG, hash: hashOf(r), by: r.organizationId === RIG ? 'RIG' : r.byName ?? 'An admin',
    name: r.scope === 'all' ? 'All coworkers' : r.scope === 'person' ? r.targetName ?? 'Someone who left' : r.scope === 'tool' ? TOOL_NAMES[r.target] ?? r.targetName ?? r.target : nameOf(r.target),
  }))
}

/** Everyone may see what is off. That the jobs of a colleague were stopped is between them and the admins. */
export async function switchesFor(q: Query, who: Person): Promise<SwitchView[]> {
  const all = await switchesOf(q, who.orgId)
  return (await isAdmin(q, who)) ? all : all.filter((s) => s.scope !== 'person' || s.target === who.userId)
}

async function exists(q: Query, orgId: string, scope: SwitchScope, target: string): Promise<boolean> {
  if (scope === 'all') return target === 'all'
  if (scope === 'person') return (await q(`SELECT 1 AS x FROM "User" WHERE "organizationId" = $1 AND "id" = $2`, orgId, target)).length === 1
  if (scope === 'tool') return Object.hasOwn(TOOL_NAMES, target) || (await q(`SELECT 1 AS x FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') AND 'model:' || "id" = $2`, orgId, target)).length > 0
  return COWORKERS.some((c) => c.id === target) || (await q(`SELECT 1 AS x FROM "CoworkerMate" WHERE "organizationId" = $1 AND "id" = $2 AND "removedAt" IS NULL`, orgId, target)).length === 1
}

/** The switch is written first and holds from then on. Only then is open work ended, job by job, so no lock is held long. */
export async function turnOff(db: CoworkerDb, who: Person, scope: SwitchScope, target: string, now = new Date()): Promise<SwitchResult> {
  const why = await db.tx(async (q): Promise<SwitchFailure | null> => {
    if (!(await isAdmin(q, who))) return 'not-allowed'
    if (!(await exists(q, who.orgId, scope, target))) return 'not-found'
    const made = await q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ($1,$2,$3,$4,$5::timestamptz) ON CONFLICT DO NOTHING RETURNING "target"`, who.orgId, scope, target, who.userId, now.toISOString())
    if (made.length > 0) await appendRecord(q, { orgId: who.orgId, event: 'switched-off', jobId: null, actorId: who.userId, summary: `${scope}: ${target}` }, now)
    return null
  })
  if (why) return { ok: false, why }
  if (scope === 'tool') return { ok: true, stopped: 0 }
  const open = await db.tx((q) => q<{ id: string; parentJobId: string | null }>(
    `SELECT "id","parentJobId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND NOT "status" = ANY($2::text[]) AND (CASE $3::text WHEN 'all' THEN "parentJobId" IS NULL WHEN 'person' THEN "parentJobId" IS NULL AND "userId" = $4 ELSE "coworkerId" = $4 END) ORDER BY "parentJobId" IS NOT NULL, "createdAt", "id"`, who.orgId, FINISHED, scope, target))
  const reason = scope === 'all' ? 'An admin stopped all coworkers.' : scope === 'person' ? 'An admin stopped your coworkers.' : 'An admin stopped this coworker.'
  let stopped = 0
  for (const j of open) if (await endOne(db, who, j, reason, now)) stopped += 1
  return { ok: true, stopped }
}

async function endOne(db: CoworkerDb, who: Person, j: { id: string; parentJobId: string | null }, reason: string, now: Date): Promise<boolean> {
  return db.tx(async (q) => {
    // Always the asking job before its helper, as everywhere else.
    if (j.parentJobId) await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, who.orgId, j.parentJobId)
    const ended = await stopTree(q, who.orgId, j.id, { reason, by: who.userId, now })
    if (!ended.some((x) => x.id === j.id)) return false
    await addMessage(q, who.orgId, j.id, 'note', reason, null, now)
    if (j.parentJobId) {
      await giveBack(q, who.orgId, j.id)
      await wake(q, who.orgId, j.parentJobId, 'waiting-for-helper', now)
    } else await wipePictures(q, who.orgId, j.id)
    return true
  })
}

/** The switch to be lifted, if this admin may lift it. RIG's own switch is never in reach of a firm. */
export async function toLift(db: CoworkerDb, who: Person, scope: SwitchScope, target: string, hash: string): Promise<{ ok: true; shown: { id: string; hash: string } } | { ok: false; why: SwitchFailure }> {
  return db.tx(async (q) => {
    if (!(await isAdmin(q, who))) return { ok: false as const, why: 'not-allowed' as const }
    const row = (await rowsOf(q, who.orgId)).find((r) => r.organizationId === who.orgId && r.scope === scope && r.target === target)
    if (!row) return { ok: false as const, why: 'not-found' as const }
    return hashOf(row) === hash ? { ok: true as const, shown: shownSwitch({ scope, target, hash }) } : { ok: false as const, why: 'content-changed' as const }
  })
}

export async function turnOn(db: CoworkerDb, approvals: Approvals, who: Person, a: { scope: SwitchScope; target: string; hash: string; check?: StepUpAnswer }, now = new Date()): Promise<SwitchResult> {
  const found = await toLift(db, who, a.scope, a.target, a.hash)
  if (!found.ok) return found
  if (!(await approvals.confirm(who.orgId, who.userId, [found.shown], a.check))) return { ok: false, why: 'check-failed' }
  return db.tx(async (q): Promise<SwitchResult> => {
    if (!(await isAdmin(q, who))) return { ok: false, why: 'not-allowed' }
    // Set anew in the meantime: that one was not shown, so it stays.
    const [row] = (await rowsOf(q, who.orgId)).filter((r) => r.organizationId === who.orgId && r.scope === a.scope && r.target === a.target && hashOf(r) === a.hash)
    const gone = row ? await q(`DELETE FROM "CoworkerSwitch" WHERE "organizationId" = $1 AND "scope" = $2 AND "target" = $3 AND "offBy" = $4 AND date_trunc('milliseconds', "offAt") = $5::timestamptz RETURNING "target"`, who.orgId, a.scope, a.target, row.offBy, row.offAt.toISOString()) : []
    if (gone.length === 0) return { ok: false, why: 'content-changed' }
    await appendRecord(q, { orgId: who.orgId, event: 'switched-on', jobId: null, actorId: who.userId, summary: `${a.scope}: ${a.target}` }, now)
    return { ok: true, stopped: 0 }
  })
}

/** Everything this person has running, helpers too. Repeating jobs start again at their next time. */
export async function stopAllMine(db: CoworkerDb, who: Person, now = new Date()): Promise<number> {
  const open = await db.tx((q) => q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND NOT "status" = ANY($3::text[]) ORDER BY "createdAt", "id"`, who.orgId, who.userId, FINISHED))
  let stopped = 0
  for (const j of open) if (await stopJob(db, who.orgId, who.userId, j.id, now)) stopped += 1
  return stopped
}

export interface Targets { coworkers: Array<{ id: string; name: string }>; tools: Array<{ id: string; name: string }>; models: Array<{ id: string; name: string }>; people: Array<{ id: string; name: string }> }
/** What an admin can turn off: coworkers, those people made too (with their maker's name), tools, models, and the jobs of one person. */
export async function targetsFor(q: Query, orgId: string): Promise<Targets> {
  const made = await q<{ id: string; name: string; maker: string | null }>(`SELECT m."id", m."name", (SELECT u."name" FROM "User" u WHERE u."id" = m."userId" AND u."organizationId" = $1) AS "maker" FROM "CoworkerMate" m WHERE m."organizationId" = $1 AND m."removedAt" IS NULL ORDER BY m."name", m."id" LIMIT 300`, orgId)
  const models = await q<{ id: string; name: string }>(`SELECT DISTINCT ON (m."id") 'model:' || m."id" AS "id", m."name" FROM "CoworkerModel" m WHERE m."organizationId" IN ($1, '*') AND m."enabled" ORDER BY m."id", m."organizationId" = '*' LIMIT 100`, orgId)
  const people = await q<{ id: string; name: string }>(`SELECT "id","name" FROM "User" WHERE "organizationId" = $1 AND "isActive" ORDER BY "name","id" LIMIT 1000`, orgId)
  return {
    coworkers: [...COWORKERS.map(({ id, name }) => ({ id, name })), ...made.map((m) => ({ id: m.id, name: m.maker ? `${m.name} (made by ${m.maker})` : m.name }))],
    tools: Object.entries(TOOL_NAMES).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)), models, people,
  }
}
