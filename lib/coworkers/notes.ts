/**
 * Memory (F11) and company knowledge (F10). A person's own notes are only theirs; a project's belong to its people; the
 * firm's to everyone in it. A coworker may write to a person's memory, unless it has read outside text in that job: then,
 * and always for project and firm notes, a person must accept it first. Notes are facts to use, never orders.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { MAX_NOTE, MAX_SKILL, MAX_TOPIC, MAX_WHEN } from './sizes'
import { mayWorkOn } from './start'

export type Scope = 'me' | 'project' | 'firm'
export interface NoteView { id: string; scope: Scope; projectId: string | null; topic: string; text: string; useWhen: string | null; status: 'kept' | 'proposed'; fromOutside: boolean; source: string | null; by: string; changedAt: Date; before: string | null; canChange: boolean; canUndo: boolean }
export type NoteFailure = 'not-found' | 'not-allowed' | 'empty' | 'holds-a-secret' | 'too-many-notes' | 'memory-is-off'
export type NoteResult = { ok: true; id: string; status: 'kept' | 'proposed' } | { ok: false; why: NoteFailure }
interface NoteDb { id: string; scope: Scope; userId: string; projectId: string | null; topic: string; text: string; useWhen: string | null; status: 'kept' | 'proposed' | 'old'; fromOutside: boolean; source: string | null; changedAt: Date; byName?: string | null; before?: string | null; canChange?: boolean; canUndo?: boolean }

/** Skills (F24) are kept by the same rules: who sees them, who accepts them, and what is never written down. */
export type NoteKind = 'fact' | 'skill'
const MAX_NOTES: Record<Scope, number> = { me: 300, project: 500, firm: 3000 }
const UNDO_DAYS = 30
/** Notes shown to a coworker at the start of a job. The rest are found by searching. */
const AT_START = 40
const AT_START_CHARS = 6000

/** Keys, passwords, codes, card and id numbers are never remembered. */
export function holdsSecret(text: string): boolean {
  return /\b(sk|pk|ghp|gho|xox[abp]|AKIA|AIza|ya29)[-_A-Za-z0-9.]{12,}|\beyJ[\w-]+\.[\w-]+|\b[A-Z]{5}\d{4}[A-Z]\b|(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?:[ -]?\d{1,7})?(?!\d)|-----BEGIN/i.test(text)
    || /(pass\s?word|passcode|passwd|\bpwd\b|\bm?pin\b(?!\s?code)|\botp\b|\bcvv\b|पासवर्ड|ओटीपी)\s*(?:is|=|:|-|है)?\s*\S*\d/iu.test(text)
}

const tidy = (s: string): string => s.normalize('NFC').replace(/[\u0000-\u0009\u000B-\u001F\u007F\u200B\u2028-\u202E\u2060-\u2069\uFEFF]/g, ' ').trim()
const isAdmin = async (q: Query, who: Person): Promise<boolean> => (await q(`SELECT 1 AS x FROM "User" WHERE "id" = $1 AND "organizationId" = $2 AND "isActive" AND "role"::text IN ('ADMIN','SUPER_ADMIN')`, who.userId, who.orgId)).length === 1
const leads = async (q: Query, who: Person, projectId: string): Promise<boolean> =>
  (await q(`SELECT 1 AS x FROM "Project" WHERE "id" = $1 AND "organizationId" = $2 AND "leadId" = $3`, projectId, who.orgId, who.userId)).length === 1 || isAdmin(q, who)

/** Everything a person may read: their own, their projects', and the firm's. `$1` firm, `$2` person. */
const MINE = `n."organizationId" = $1 AND ((n."scope" = 'me' AND n."userId" = $2) OR n."scope" = 'firm' OR (n."scope" = 'project' AND EXISTS (
  SELECT 1 FROM "Project" p JOIN "User" u ON u."id" = $2 AND u."organizationId" = $1 WHERE p."id" = n."projectId" AND p."organizationId" = $1
    AND (u."role"::text IN ('ADMIN','SUPER_ADMIN') OR p."leadId" = $2 OR EXISTS (SELECT 1 FROM "ProjectMember" m WHERE m."projectId" = p."id" AND m."userId" = $2)))))`

export class Notes {
  private readonly now: () => number
  private readonly kind: NoteKind
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number; kind?: NoteKind }) { this.now = cfg.now ?? Date.now; this.kind = cfg.kind ?? 'fact' }

  async isAdmin(who: Person): Promise<boolean> { return this.cfg.db.tx((q) => isAdmin(q, who)) }
  async memoryOn(who: Person): Promise<boolean> { return this.cfg.db.tx((q) => memoryOn(q, who)) }
  async setMemory(who: Person, on: boolean): Promise<void> {
    await this.cfg.db.tx((q) => q(`INSERT INTO "CoworkerPerson" ("organizationId","userId","memoryOn") VALUES ($1,$2,$3::boolean) ON CONFLICT ("organizationId","userId") DO UPDATE SET "memoryOn" = $3::boolean`, who.orgId, who.userId, on))
  }

  /** For the page. Another person's own memory is never here, not even for an admin. */
  async list(who: Person): Promise<NoteView[]> {
    const rows = await this.cfg.db.tx((q) => q<NoteDb>(
      `SELECT n.*, (n."scope" = 'me' OR EXISTS (SELECT 1 FROM "User" a WHERE a."id" = $2 AND a."organizationId" = $1 AND a."role"::text IN ('ADMIN','SUPER_ADMIN')) OR EXISTS (SELECT 1 FROM "Project" l WHERE l."id" = n."projectId" AND l."leadId" = $2)) AS "canChange",
              EXISTS (SELECT 1 FROM "CoworkerNote" b WHERE b."id" = n."replacesId" AND b."status" = 'old') AS "canUndo",
              (SELECT "name" FROM "User" WHERE "id" = n."userId") AS "byName",
              (SELECT o."text" FROM "CoworkerNote" o WHERE o."organizationId" = $1 AND n."status" = 'proposed' AND o."status" = 'kept' AND o."kind" = n."kind" AND o."scope" = n."scope" AND lower(o."topic") = lower(n."topic") AND o."projectId" IS NOT DISTINCT FROM n."projectId" AND (n."scope" <> 'me' OR o."userId" = n."userId") LIMIT 1) AS "before"
       FROM "CoworkerNote" n WHERE ${MINE} AND n."kind" = '${this.kind}' AND n."status" <> 'old' ORDER BY (n."status" = 'proposed') DESC, n."changedAt" DESC, n."id" LIMIT 1000`, who.orgId, who.userId))
    return rows.map((n) => ({ id: n.id, scope: n.scope, projectId: n.projectId, topic: n.topic, text: n.text, useWhen: n.useWhen, status: n.status as NoteView['status'], fromOutside: n.fromOutside, source: n.source, by: n.byName ?? 'Someone who left', changedAt: n.changedAt, before: n.before ?? null, canChange: n.canChange ?? false, canUndo: (n.canUndo ?? false) && (n.canChange ?? false) }))
  }

  /** A person writes or changes a note on the page. */
  write(who: Person, a: { scope: Scope; projectId: string | null; topic: string; text: string; useWhen?: string }): Promise<NoteResult> {
    return this.cfg.db.tx((q) => this.put(q, who, { ...a, useWhen: a.useWhen ?? null, status: 'kept', fromOutside: false, source: null, jobId: null }))
  }

  /** A person suggests one; someone who may accept it decides. */
  suggest(who: Person, a: { scope: Scope; projectId: string | null; topic: string; text: string; useWhen?: string }): Promise<NoteResult> {
    return this.cfg.db.tx((q) => this.put(q, who, { ...a, useWhen: a.useWhen ?? null, status: 'proposed', fromOutside: false, source: null, jobId: null }))
  }

  /** A coworker writes one down. */
  async fromCoworker(who: Person & { jobId: string }, a: { scope: Scope; projectId: string | null; topic: string; text: string; source: string | null; useWhen?: string }): Promise<NoteResult> {
    return this.cfg.db.tx(async (q) => {
      const [job] = await q<{ sawOutsideText: boolean }>(`SELECT "sawOutsideText" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, who.jobId)
      if (this.kind === 'fact' && a.scope === 'me' && !(await memoryOn(q, who))) return { ok: false, why: 'memory-is-off' }
      const outside = job?.sawOutsideText ?? true
      return this.put(q, who, { ...a, useWhen: a.useWhen ?? null, jobId: who.jobId, fromOutside: outside, status: this.kind === 'fact' && a.scope === 'me' && !outside ? 'kept' : 'proposed' })
    })
  }

  private async put(q: Query, who: Person, a: { scope: Scope; projectId: string | null; topic: string; text: string; status: 'kept' | 'proposed'; fromOutside: boolean; source: string | null; jobId: string | null; useWhen: string | null }): Promise<NoteResult> {
    const [topic, text] = [tidy(a.topic).replace(/\s+/g, ' '), tidy(a.text)]
    if (topic === '' || text === '' || topic.length > MAX_TOPIC || text.length > (this.kind === 'skill' ? MAX_SKILL : MAX_NOTE)) return { ok: false, why: 'empty' }
    const useWhen = this.kind === 'skill' ? tidy(a.useWhen ?? '').replace(/\s+/g, ' ') : null
    if (useWhen !== null && (useWhen === '' || useWhen.length > MAX_WHEN)) return { ok: false, why: 'empty' }
    if (holdsSecret(`${topic}\n${text}\n${useWhen ?? ''}`) || holdsSecret(a.source ?? '')) return { ok: false, why: 'holds-a-secret' }
    const projectId = a.scope === 'project' ? a.projectId : null
    if (a.scope === 'project' && (!projectId || !(await mayWorkOn(q, who, projectId)))) return { ok: false, why: 'not-found' }
    if (a.status === 'kept' && !(await mayAccept(q, who, a.scope, projectId))) return { ok: false, why: 'not-allowed' }
    await q(`SELECT pg_advisory_xact_lock(7208, hashtext($1))::text`, `${who.orgId}\n${a.scope}\n${a.scope === 'me' ? who.userId : projectId ?? ''}`)
    const [n] = await q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerNote" WHERE "organizationId" = $1 AND "kind" = '${this.kind}' AND "scope" = $2 AND "status" <> 'old' AND ($2 <> 'me' OR "userId" = $3) AND "projectId" IS NOT DISTINCT FROM $4`, who.orgId, a.scope, who.userId, projectId)
    if (Number(n!.n) >= MAX_NOTES[a.scope]) return { ok: false, why: 'too-many-notes' }
    const id = randomUUID()
    const now = new Date(this.now())
    const replaced = a.status === 'kept' ? await this.retire(q, who.orgId, a.scope, who.userId, projectId, topic, now) : null
    await q(
      `INSERT INTO "CoworkerNote" ("id","organizationId","scope","userId","projectId","topic","text","status","fromOutside","source","jobId","replacesId","acceptedBy","createdAt","changedAt","kind","useWhen")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::boolean,$10,$11,$12,$13,$14::timestamptz,$14::timestamptz,$15,$16)`,
      id, who.orgId, a.scope, who.userId, projectId, topic, text, a.status, a.fromOutside, a.source?.slice(0, 500) ?? null, a.jobId, replaced, a.status === 'kept' ? who.userId : null, now.toISOString(), this.kind, useWhen,
    )
    // The words themselves stay out of the record for a person's own memory: admins can read the record.
    await appendRecord(q, { orgId: who.orgId, event: `note-${a.status}`, jobId: a.jobId, actorId: who.userId, summary: a.scope === 'me' ? 'own memory' : `${a.scope}: ${topic}` }, now)
    return { ok: true, id, status: a.status }
  }

  private async retire(q: Query, orgId: string, scope: Scope, userId: string, projectId: string | null, topic: string, now: Date): Promise<string | null> {
    const [old] = await q<{ id: string }>(
      `UPDATE "CoworkerNote" SET "status" = 'old', "changedAt" = $6::timestamptz WHERE "organizationId" = $1 AND "kind" = '${this.kind}' AND "scope" = $2 AND "status" = 'kept' AND ($2 <> 'me' OR "userId" = $3) AND "projectId" IS NOT DISTINCT FROM $4 AND lower("topic") = lower($5) RETURNING "id"`,
      orgId, scope, userId, projectId, topic, now.toISOString(),
    )
    return old?.id ?? null
  }

  /** A person accepts what a coworker proposed, exactly as they saw it, or throws it away. */
  async answer(who: Person, id: string, yes: boolean, seen: string): Promise<NoteResult> {
    return this.cfg.db.tx(async (q) => {
      const [n] = await q<NoteDb>(`SELECT * FROM "CoworkerNote" n WHERE n."id" = $3 AND n."kind" = '${this.kind}' AND n."status" = 'proposed' AND ${MINE} FOR UPDATE`, who.orgId, who.userId, id)
      if (!n || (yes && n.text !== seen)) return { ok: false, why: 'not-found' }
      const own = n.userId === who.userId
      if (!(await mayAccept(q, who, n.scope, n.projectId)) && !(own && !yes)) return { ok: false, why: 'not-allowed' }
      const now = new Date(this.now())
      if (!yes) {
        await q(`DELETE FROM "CoworkerNote" WHERE "id" = $1`, id)
        return { ok: true, id, status: 'proposed' }
      }
      const replaced = await this.retire(q, who.orgId, n.scope, n.userId, n.projectId, n.topic, now)
      await q(`UPDATE "CoworkerNote" SET "status" = 'kept', "acceptedBy" = $2, "replacesId" = $3, "changedAt" = $4::timestamptz WHERE "id" = $1`, id, who.userId, replaced, now.toISOString())
      await appendRecord(q, { orgId: who.orgId, event: 'note-accepted', jobId: null, actorId: who.userId, summary: n.scope === 'me' ? 'own memory' : `${n.scope}: ${n.topic}` }, now)
      return { ok: true, id, status: 'kept' }
    })
  }

  /** Gone for good, with every older version of it. */
  async remove(who: Person, id: string): Promise<boolean> {
    return this.cfg.db.tx(async (q) => {
      const [n] = await q<NoteDb>(`SELECT * FROM "CoworkerNote" n WHERE n."id" = $3 AND n."kind" = '${this.kind}' AND n."status" <> 'old' AND ${MINE} FOR UPDATE`, who.orgId, who.userId, id)
      if (!n || !(await mayAccept(q, who, n.scope, n.projectId))) return false
      await q(
        `DELETE FROM "CoworkerNote" WHERE "id" = $2 OR ("organizationId" = $1 AND "kind" = '${this.kind}' AND "status" = 'old' AND "scope" = $3 AND lower("topic") = lower($4) AND "projectId" IS NOT DISTINCT FROM $5 AND ($3 <> 'me' OR "userId" = $6))`,
        who.orgId, id, n.scope, n.topic, n.projectId, n.userId,
      )
      await appendRecord(q, { orgId: who.orgId, event: 'note-deleted', jobId: null, actorId: who.userId, summary: n.scope === 'me' ? 'own memory' : `${n.scope}: ${n.topic}` }, new Date(this.now()))
      return true
    })
  }

  /** Puts back what was there before the last change. */
  async undo(who: Person, id: string): Promise<boolean> {
    return this.cfg.db.tx(async (q) => {
      const [n] = await q<NoteDb & { replacesId: string | null }>(`SELECT * FROM "CoworkerNote" n WHERE n."id" = $3 AND n."kind" = '${this.kind}' AND n."status" = 'kept' AND ${MINE} FOR UPDATE`, who.orgId, who.userId, id)
      if (!n?.replacesId || !(await mayAccept(q, who, n.scope, n.projectId))) return false
      if ((await q(`SELECT 1 AS x FROM "CoworkerNote" WHERE "id" = $1 AND "organizationId" = $2 AND "status" = 'old'`, n.replacesId, who.orgId)).length === 0) return false
      await q(`DELETE FROM "CoworkerNote" WHERE "id" = $1`, id)
      await q(`UPDATE "CoworkerNote" SET "status" = 'kept', "changedAt" = $2::timestamptz WHERE "id" = $1`, n.replacesId, new Date(this.now()).toISOString())
      return true
    })
  }

  /** For a coworker. Only accepted notes, of this person, this job's project, and the firm. Best match first. */
  async search(who: Person & { projectId: string | null }, scopes: readonly Scope[], text: string): Promise<Array<{ id: string; scope: Scope; topic: string; text: string; useWhen: string | null; source: string | null; changedAt: Date; fromOutside: boolean }>> {
    const words = [...new Set(tidy(text).toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 1))].slice(0, 12)
    return this.cfg.db.tx(async (q) => {
      const use = this.kind === 'fact' && scopes.includes('me') && !(await memoryOn(q, who)) ? scopes.filter((s) => s !== 'me') : scopes
      return q(
        `SELECT * FROM (SELECT n."id", n."scope", n."topic", n."text", n."useWhen", n."source", n."changedAt", n."fromOutside",
           (SELECT count(*) + count(*) FILTER (WHERE strpos(lower(n."topic"), w) > 0) FROM unnest($4::text[]) w WHERE strpos(lower(n."topic" || ' ' || COALESCE(n."useWhen", '') || ' ' || n."text"), w) > 0) AS hits
         FROM "CoworkerNote" n WHERE ${MINE} AND n."kind" = '${this.kind}' AND n."status" = 'kept' AND n."scope" = ANY($3::text[]) AND (n."scope" <> 'project' OR n."projectId" = $5)) f
         WHERE hits > 0 OR cardinality($4::text[]) = 0 ORDER BY hits DESC, "changedAt" DESC, "id" LIMIT 20`,
        who.orgId, who.userId, use, words, who.projectId,
      )
    })
  }

  /** Old versions go after 30 days; notes of people who left, and of no use to anyone, go too. */
  async clean(): Promise<void> {
    await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerNote" WHERE "status" = 'old' AND "changedAt" < $1::timestamptz`, new Date(this.now() - UNDO_DAYS * 86_400_000).toISOString()))
  }
}

async function mayAccept(q: Query, who: Person, scope: Scope, projectId: string | null): Promise<boolean> {
  if (scope === 'me') return true // MINE already allows only their own
  return scope === 'firm' ? isAdmin(q, who) : projectId !== null && leads(q, who, projectId)
}
async function memoryOn(q: Query, who: Person): Promise<boolean> {
  const [p] = await q<{ memoryOn: boolean }>(`SELECT "memoryOn" FROM "CoworkerPerson" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)
  return p?.memoryOn ?? true
}

/** What a coworker is told at the start of a job: this person's own notes, and the project's. Empty when there are none. */
export async function startNotes(q: Query, who: Person & { projectId: string | null }): Promise<string> {
  const rows = await q<{ topic: string; text: string; scope: Scope }>(
    `SELECT n."topic", n."text", n."scope" FROM "CoworkerNote" n WHERE ${MINE} AND n."kind" = 'fact' AND n."status" = 'kept' AND ((n."scope" = 'me' AND $4::boolean) OR (n."scope" = 'project' AND n."projectId" = $3)) ORDER BY n."changedAt" DESC, n."id" LIMIT ${AT_START}`,
    who.orgId, who.userId, who.projectId, await memoryOn(q, who),
  )
  let left = AT_START_CHARS
  const lines = rows.map((r) => `- ${r.scope === 'project' ? '(this project) ' : ''}${r.topic}: ${r.text.replace(/\s+/g, ' ')}`).filter((l) => (left -= l.length) >= 0)
  return lines.length > 0 ? lines.join('\n') : ''
}
