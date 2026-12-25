/**
 * A firm's own checks of finished work: "always check EMD amount, validity and page numbers". Anyone may put one forward,
 * only an admin turns it on. This is the page's side; look-over.ts does the reading.
 */
import { randomUUID } from 'node:crypto'

import { canonicalJson, sha256Hex } from './canonical'
import type { CoworkerDb, Query } from './db'
import { hasHidden } from './added-text'
import { LEVELS, stateWords, type CheckOutcome, type Level, type LookedOver, type ThingKind } from './look-over-words'
import { holdsSecret } from './notes'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { isAdmin } from './staff'
import { mayWorkOn } from './start'

export interface CheckText { name: string; kinds: ThingKind[]; onlyFor: string | null; level: Level; text: string; /** Only for this project, or only for the projects of this client. Never both. */ projectId?: string | null; clientId?: string | null }
export interface CheckView extends CheckText { id: string; status: 'proposed' | 'on'; by: string; at: Date; /** What the page shows is what is accepted. */ hash: string; mine: boolean; /** The name of its project or client, or null: it is for all work. */ onlyIn: string | null }
export type CheckFailure = 'not-allowed' | 'not-found' | 'content-changed' | 'holds-a-secret' | 'hidden-letters' | 'empty' | 'too-many-checks' | 'no-such-project' | 'no-such-client' | 'project-or-client'
/** All of them go into one question to one reader, so there cannot be very many. */
const MOST_ON = 20
const MOST_PROPOSED = 50

type Row = CheckText & { id: string; organizationId: string; status: 'proposed' | 'on'; byUserId: string; createdAt: Date; byName?: string | null; inName?: string | null }
const hashOf = (r: CheckText & { id: string }): string => sha256Hex(canonicalJson({ v: 1, id: r.id, name: r.name, kinds: [...r.kinds].sort(), onlyFor: r.onlyFor, level: r.level, text: r.text, ...(r.projectId ? { projectId: r.projectId } : {}), ...(r.clientId ? { clientId: r.clientId } : {}) }))
/** Projects this person works on, and their clients: a check may be for one of them. A name of any other is never shown. */
const MY_PROJECT = (id: string, person: string): string => `EXISTS (SELECT 1 FROM "User" u WHERE u."id" = ${person} AND u."organizationId" = $1 AND (u."role"::text IN ('ADMIN','SUPER_ADMIN') OR p."leadId" = u."id" OR EXISTS (SELECT 1 FROM "ProjectMember" m WHERE m."projectId" = p."id" AND m."userId" = u."id"))) AND p."organizationId" = $1 AND ${id}`

export interface LookView { id: string; kind: ThingKind; target: string; name: string; state: 'reading' | 'ready' | 'not-read'; words: string; at: Date | null; /** Compared with these papers of the job. */ papers: string[]; checks: CheckOutcome[]; /** For the message box: asks the coworker to put it right. Holds no words of the file. */ ask: string | null }

export class FirmChecks {
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) {}
  private readonly now = (): string => new Date((this.cfg.now ?? Date.now)()).toISOString()

  async list(who: Person): Promise<{ checks: CheckView[]; isAdmin: boolean; clients: Array<{ id: string; name: string }> }> {
    return this.cfg.db.tx(async (q) => {
      const rows = await q<Row>(`SELECT c.*, (SELECT u."name" FROM "User" u WHERE u."id" = c."byUserId" AND u."organizationId" = $1) AS "byName",
           CASE WHEN c."projectId" IS NOT NULL THEN (SELECT p."name" FROM "Project" p WHERE p."organizationId" = $1 AND p."id" = c."projectId") WHEN c."clientId" IS NOT NULL THEN (SELECT k."name" FROM "Client" k WHERE k."organizationId" = $1 AND k."id" = c."clientId") END AS "inName"
         FROM "CoworkerFirmCheck" c WHERE c."organizationId" = $1 AND c."status" <> 'ended' AND ((c."projectId" IS NULL AND c."clientId" IS NULL) OR EXISTS (SELECT 1 FROM "Project" p WHERE ${MY_PROJECT(`(p."id" = c."projectId" OR p."clientId" = c."clientId")`, '$2')})) ORDER BY c."status" DESC, c."createdAt", c."id"`, who.orgId, who.userId)
      const clients = await q<{ id: string; name: string }>(`SELECT DISTINCT k."id", k."name" FROM "Client" k JOIN "Project" p ON p."clientId" = k."id" WHERE k."organizationId" = $1 AND ${MY_PROJECT('p."isActive"', '$2')} ORDER BY k."name", k."id" LIMIT 300`, who.orgId, who.userId)
      return { isAdmin: await isAdmin(q, who), clients, checks: rows.map((r) => ({ id: r.id, name: r.name, kinds: r.kinds, onlyFor: r.onlyFor, level: r.level, text: r.text, status: r.status, by: r.byName ?? 'Someone who left', at: r.createdAt, hash: hashOf(r), mine: r.byUserId === who.userId, projectId: r.projectId ?? null, clientId: r.clientId ?? null, onlyIn: r.projectId || r.clientId ? r.inName ?? 'a project that is gone' : null })) }
    })
  }

  /** An admin's own is on at once. Anyone else's waits for an admin. To change one, write a new one and end the old. */
  async add(who: Person, c: CheckText): Promise<{ ok: true; id: string; status: 'proposed' | 'on' } | { ok: false; why: CheckFailure }> {
    const all = [c.name, c.onlyFor ?? '', c.text]
    if (c.name.trim() === '' || c.text.trim() === '' || c.kinds.length === 0) return { ok: false, why: 'empty' }
    if (all.some(hasHidden)) return { ok: false, why: 'hidden-letters' }
    if (all.some(holdsSecret)) return { ok: false, why: 'holds-a-secret' }
    if (c.projectId && c.clientId) return { ok: false, why: 'project-or-client' }
    return this.cfg.db.tx(async (q) => {
      await lock(q, who.orgId)
      const admin = await isAdmin(q, who)
      if (c.projectId && !(await mayWorkOn(q, who, c.projectId))) return { ok: false as const, why: 'no-such-project' as const }
      if (c.clientId && (await q(`SELECT 1 AS x FROM "Project" p WHERE ${MY_PROJECT('p."clientId" = $3', '$2')} LIMIT 1`, who.orgId, who.userId, c.clientId)).length === 0) return { ok: false as const, why: 'no-such-client' as const }
      const status = admin ? 'on' as const : 'proposed' as const
      if ((await count(q, who.orgId, status)) >= (admin ? MOST_ON : MOST_PROPOSED)) return { ok: false as const, why: 'too-many-checks' as const }
      const id = randomUUID()
      await q(`INSERT INTO "CoworkerFirmCheck" ("id","organizationId","name","kinds","onlyFor","level","text","status","byUserId","createdAt","acceptedBy","acceptedAt","projectId","clientId") VALUES ($1,$2,$3,$4::text[],$5,$6,$7,$8,$9,$10::timestamptz,$11,$12::timestamptz,$13,$14)`,
        id, who.orgId, c.name.trim(), [...new Set(c.kinds)], c.onlyFor?.trim() || null, c.level, c.text.trim(), status, who.userId, this.now(), admin ? who.userId : null, admin ? this.now() : null, c.projectId ?? null, c.clientId ?? null)
      await appendRecord(q, { orgId: who.orgId, event: admin ? 'firm-check-on' : 'firm-check-proposed', jobId: null, actorId: who.userId, summary: c.name.trim() }, new Date(this.now()))
      return { ok: true as const, id, status }
    })
  }

  async accept(who: Person, id: string, shownHash: string): Promise<{ ok: true } | { ok: false; why: CheckFailure }> {
    return this.cfg.db.tx(async (q) => {
      await lock(q, who.orgId)
      if (!(await isAdmin(q, who))) return { ok: false as const, why: 'not-allowed' as const }
      const [r] = await q<Row>(`SELECT * FROM "CoworkerFirmCheck" WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'proposed'`, who.orgId, id)
      if (!r) return { ok: false as const, why: 'not-found' as const }
      if (hashOf(r) !== shownHash) return { ok: false as const, why: 'content-changed' as const }
      if ((await count(q, who.orgId, 'on')) >= MOST_ON) return { ok: false as const, why: 'too-many-checks' as const }
      await q(`UPDATE "CoworkerFirmCheck" SET "status" = 'on', "acceptedBy" = $3, "acceptedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id, who.userId, this.now())
      await appendRecord(q, { orgId: who.orgId, event: 'firm-check-on', jobId: null, actorId: who.userId, summary: r.name }, new Date(this.now()))
      return { ok: true as const }
    })
  }

  /** An admin ends any of them. Someone else may only take back what they put forward and nobody accepted yet. */
  async end(who: Person, id: string): Promise<{ ok: true } | { ok: false; why: CheckFailure }> {
    return this.cfg.db.tx(async (q) => {
      const [r] = await q<{ name: string }>(`UPDATE "CoworkerFirmCheck" SET "status" = 'ended', "endedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" <> 'ended' AND ($5::boolean OR ("status" = 'proposed' AND "byUserId" = $3)) RETURNING "name"`, who.orgId, id, who.userId, this.now(), await isAdmin(q, who))
      if (!r) return { ok: false as const, why: 'not-found' as const }
      await appendRecord(q, { orgId: who.orgId, event: 'firm-check-ended', jobId: null, actorId: who.userId, summary: r.name }, new Date(this.now()))
      return { ok: true as const }
    })
  }

  /** What the reader said about the finished work of this person's job. Nobody else sees it, not even an admin. */
  async looks(who: Person, jobId: string): Promise<LookView[]> {
    const rows = await this.cfg.db.tx((q) => q<{ id: string; kind: ThingKind; target: string; name: string; status: string; result: LookedOver | null; doneAt: Date | null }>(
      `SELECT "id","kind","target","name","status","result","doneAt" FROM "CoworkerLookOver" WHERE "organizationId" = $1 AND "userId" = $2 AND "jobId" = $3 ORDER BY "startedAt", "id"`, who.orgId, who.userId, jobId))
    return rows.map((r) => {
      const said = r.status === 'done' ? r.result : null
      const checks = [...(said?.checks ?? [])].sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level))
      return { id: r.id, kind: r.kind, target: r.target, name: r.name, state: !said ? 'reading' : said.why ? 'not-read' : 'ready', words: said ? stateWords(said) : 'It is being looked over now.', at: r.doneAt, papers: said?.papers ?? [], checks, ask: askFor(r.name, r.kind, checks) }
    })
  }
}

/** Only the firm's own words and page numbers. A quote from a file must never turn into something the person said. */
function askFor(name: string, kind: ThingKind, checks: readonly CheckOutcome[]): string | null {
  const open = checks.filter((c) => c.state === 'faults' || c.state === 'missing')
  if (open.length === 0) return null
  const lines = open.map((c) => { const places = [...new Set(c.faults.map((f) => f.place).filter((p) => p !== null))]; const papers = [...new Set(c.faults.flatMap((f) => (f.other ? [`"${f.other.name}"${f.other.place ? `, ${f.other.place}` : ''}`] : [])))]; return `- ${c.name}: ${c.text}${places.length > 0 ? ` (look at ${places.join(', ')}${papers.length > 0 ? `; compare with ${papers.join('; ')}` : ''})` : ''}` })
  return `Please look again at ${kind === 'answer' ? 'your answer' : `the file "${name}"`} and put right what does not fit our checks:\n${lines.join('\n')}`
}

const lock = (q: Query, orgId: string): Promise<unknown> => q(`SELECT pg_advisory_xact_lock(7263, hashtext($1))::text`, orgId)
const count = async (q: Query, orgId: string, status: string): Promise<number> => (await q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerFirmCheck" WHERE "organizationId" = $1 AND "status" = $2`, orgId, status))[0]!.n
