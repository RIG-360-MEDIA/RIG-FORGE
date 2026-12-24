/**
 * The worker's side of a firm's own checks. When a job has finished a file or an answer that a check is for, a reader that
 * did not make it gets only that one thing and the checks, through the model door. It has no tools and changes nothing; what
 * it finds goes to the person.
 */
import { randomUUID } from 'node:crypto'

import { letGoOn } from './check-back'
import { FOR_JOB, unlooked } from './check-things'
import type { CoworkerDb, Query } from './db'
import { keepText } from './files'
import { lookOverAsk, outcomesIn, TYPE_OF, type LookedOver, type OneCheck, type Paper, type ThingKind } from './look-over-words'
import type { ModelDoor } from './model-door'
import type { OfficeAnswer, OfficeWork } from './office'
import { appendRecord } from './record'
import { issueTicket, type TicketKeys } from './ticket'
import { CHECKER } from './tools-check'

const LOST_MS = 45 * 60_000
const MOST_TRIES = 3
/** Work that was finished longer ago is left alone, also when a check is turned on today. */
const FRESH_MS = 24 * 3_600_000
/** So many other papers of the job are read next to the work. */
const MOST_PAPERS = 6
const OFFICE_TYPES = ['docx', 'pdf', 'xlsx', 'pptx']

interface Row { id: string; organizationId: string; userId: string; jobId: string; kind: ThingKind; target: string; name: string; tries: number; startedAt: Date }
export interface LookOverConfig {
  db: CoworkerDb
  door: Pick<ModelDoor, 'ask'>
  keys: TicketKeys
  /** The locked document box. */
  office: { open: (w: OfficeWork, signal?: AbortSignal) => Promise<OfficeAnswer> }
  stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>
  now?: () => number
}

/** Files and answers of jobs that rest now, for which a check is on and which nobody has looked over. Work a job waits for comes first. `$1` now, `$2` oldest. */
const NEXT = `WITH ${unlooked(`j."organizationId" IN (SELECT "organizationId" FROM "CoworkerFirmCheck" WHERE "status" = 'on') AND j."status" IN ('done','waiting') AND j."updatedAt" > $2::timestamptz`, false)}
  INSERT INTO "CoworkerLookOver" ("id","organizationId","userId","jobId","kind","target","name","startedAt")
  SELECT gen_random_uuid()::text, t."organizationId", t."userId", t."jobId", t."kind", t."target", t."name", $1::timestamptz FROM "things" t JOIN "rests" r ON r."id" = t."jobId"
    ORDER BY (r."statusReason" IS NOT DISTINCT FROM 'being-checked') DESC, t."createdAt" LIMIT 1
  ON CONFLICT DO NOTHING RETURNING *`

export class LookOver {
  private readonly now: () => number
  constructor(private readonly cfg: LookOverConfig) { this.now = cfg.now ?? Date.now }

  /** One thing, if there is one. True when there was. */
  async runOne(): Promise<boolean> {
    const l = await this.cfg.db.tx((q) => this.claim(q))
    if (!l) return false
    if (l.tries > MOST_TRIES || !(await this.cfg.db.tx((q) => this.cfg.stillHere(q, l.organizationId, l.userId)))) return this.end(l, null, { why: 'not-read', whole: false, checks: [] })
    const made = await this.cfg.db.tx((q) => this.job(q, l))
    if (made === null) return this.end(l, null, { why: 'not-read', whole: false, checks: [] })
    try {
      return await this.end(l, made.id, await this.read(l, made))
    } catch (e) {
      // Something of ours broke: tried again later, and the fault goes to the log.
      await this.cfg.db.tx(async (q) => { await this.close(q, l, made.id, 'failed'); await q(`UPDATE "CoworkerLookOver" SET "status" = 'again' WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'running' AND "tries" = $3::int`, l.organizationId, l.id, l.tries) })
      throw e
    }
  }

  private async claim(q: Query): Promise<Row | null> {
    const now = new Date(this.now())
    const [open] = await q<Row>(
      `UPDATE "CoworkerLookOver" SET "status" = 'running', "startedAt" = $1::timestamptz, "tries" = "tries" + 1 WHERE "id" = (SELECT "id" FROM "CoworkerLookOver" WHERE ("status" = 'again' AND "startedAt" <= $3::timestamptz) OR ("status" = 'running' AND "startedAt" <= $2::timestamptz) ORDER BY "startedAt" LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
      now.toISOString(), new Date(now.getTime() - LOST_MS).toISOString(), new Date(now.getTime() - 60_000).toISOString())
    if (open) return open
    const [next] = await q<Row>(NEXT, now.toISOString(), new Date(now.getTime() - FRESH_MS).toISOString())
    return next ?? null
  }

  /** A small job of its own, so the cost counts for the person and the door holds its rules: the same model, and a file counts as private, as everywhere. */
  private async job(q: Query, l: Row): Promise<{ id: string; projectId: string | null } | null> {
    const now = new Date(this.now())
    await q(`UPDATE "CoworkerJob" SET "status" = 'failed', "updatedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "checkId" = $2 AND "status" = 'planning'`, l.organizationId, l.id, now.toISOString())
    const id = randomUUID()
    const [made] = await q<{ projectId: string | null }>(
      `INSERT INTO "CoworkerJob" ("id","organizationId","userId","projectId","coworkerId","goal","status","modelId","label","createdAt","updatedAt","deadlineAt","maxSteps","checkId")
       SELECT $3, "organizationId", "userId", "projectId", $4, 'Look over finished work', 'planning', "modelId", GREATEST("label", $8::int), $5::timestamptz, $5::timestamptz, $6::timestamptz, 5, $7 FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 RETURNING "projectId"`,
      l.organizationId, l.jobId, id, CHECKER, now.toISOString(), new Date(now.getTime() + LOST_MS).toISOString(), l.id, l.kind === 'answer' ? 0 : 2)
    return made ? { id, projectId: made.projectId } : null
  }

  private async read(l: Row, job: { id: string; projectId: string | null }): Promise<LookedOver> {
    const none = (why: string): LookedOver => ({ why, whole: false, checks: [] })
    const checks = await this.cfg.db.tx((q) => q<OneCheck>(`SELECT c."id",c."name",c."level",c."onlyFor",c."text" FROM "CoworkerFirmCheck" c JOIN "CoworkerJob" j ON j."organizationId" = c."organizationId" AND j."id" = $3 WHERE c."organizationId" = $1 AND c."status" = 'on' AND $2 = ANY(c."kinds") AND ${FOR_JOB} ORDER BY c."createdAt", c."id"`, l.organizationId, l.kind, l.jobId))
    if (checks.length === 0) return none('not-read')
    const text = await this.words(l)
    if (text === null || text.replace(/\[(page|sheet|slide) [^\]\n]*\]|\((?:no text on this page|most of this page is|an empty page|a drawing made of lines)[^)]*\)/g, '').trim() === '') return none('no-words')
    const papers = await this.papers(l)
    const { ask, whole } = lookOverAsk({ kind: l.kind, name: l.name, text }, checks, papers)
    const who = { orgId: l.organizationId, userId: l.userId, projectId: job.projectId, coworkerId: CHECKER, jobId: job.id }
    const said = await this.cfg.door.ask(issueTicket(who, 'model-door', this.cfg.keys, this.now()), 'look-over', ask, 'coworker', AbortSignal.timeout(LOST_MS))
    if (!said.ok) { if (said.why === 'model-away' || said.why === 'model-failed') throw new Error(`the reader did not answer: ${said.why}`); return none(said.why) }
    const found = outcomesIn(said.reply.text, text, whole, checks, papers)
    if (!found) throw new Error('the reader gave no clear answer')
    return { why: null, whole, ...(papers.length > 0 ? { papers: papers.map((p) => p.name) } : {}), checks: found }
  }

  /** The words of the thing: kept already, or taken out once in the locked box. */
  private async words(l: Row): Promise<string | null> {
    if (l.kind === 'answer') return (await this.cfg.db.tx((q) => q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "id" = $3`, l.organizationId, l.jobId, l.target)))[0]?.text ?? null
    return this.fileWords(l, l.target, TYPE_OF[l.kind])
  }

  /** What the person gave to the job and what else was made in it: the newest of each name. Never a paper of another job. */
  private async papers(l: Row): Promise<Paper[]> {
    const rows = await this.cfg.db.tx((q) => q<{ id: string; name: string; type: string }>(
      `SELECT f."id", f."name", f."type" FROM "CoworkerFile" f JOIN "CoworkerJob" j ON j."organizationId" = $1 AND j."id" = $2 WHERE f."organizationId" = $1 AND f."jobId" = $2 AND f."id" <> $3 AND f."name" <> $4 AND (f."text" IS NOT NULL OR f."type" = ANY($5::text[]))
         AND ($6 <> 'answer' OR j."label" >= 2)
         AND NOT EXISTS (SELECT 1 FROM "CoworkerFile" n WHERE n."organizationId" = $1 AND n."jobId" = $2 AND n."name" = f."name" AND n."no" > f."no") ORDER BY (f."source" = 'coworker'), f."createdAt", f."id" LIMIT ${MOST_PAPERS}`,
      l.organizationId, l.jobId, l.target, l.name, OFFICE_TYPES, l.kind))
    const papers: Paper[] = []
    for (const r of rows) {
      const text = await this.fileWords(l, r.id, r.type)
      if (text !== null && text.trim() !== '') papers.push({ name: r.name, text })
    }
    return papers
  }

  private async fileWords(l: Row, id: string, type: string): Promise<string | null> {
    const [f] = await this.cfg.db.tx((q) => q<{ bytes: Uint8Array; text: string | null }>(`SELECT "bytes","text" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 AND "id" = $3`, l.organizationId, l.jobId, id))
    if (!f || f.text !== null) return f?.text ?? null
    const r = await this.cfg.office.open({ do: 'read', type: type as 'pdf', bytes: Buffer.from(f.bytes) })
    if (!r.ok) return null
    const text = String(r.value.text).replaceAll('\u0000', '')
    await this.cfg.db.tx((q) => keepText(q, l.organizationId, id, text, Array.isArray(r.value.notes) ? r.value.notes.map(String) : []))
    return text
  }

  private async close(q: Query, l: Row, jobId: string, status: 'done' | 'failed'): Promise<void> {
    await q(`UPDATE "CoworkerJob" SET "status" = $3, "updatedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'planning'`, l.organizationId, jobId, status, new Date(this.now()).toISOString())
  }

  private async end(l: Row, jobId: string | null, result: LookedOver): Promise<true> {
    const now = new Date(this.now())
    await this.cfg.db.tx(async (q) => {
      const done = await q(`UPDATE "CoworkerLookOver" SET "status" = 'done', "result" = $3::jsonb, "doneAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'running' AND "tries" = $5::int RETURNING "id"`, l.organizationId, l.id, JSON.stringify(result), now.toISOString(), l.tries)
      if (jobId) await this.close(q, l, jobId, 'done')
      if (done.length === 0) return
      const open = result.checks.filter((c) => c.state === 'faults' || c.state === 'missing').length
      await appendRecord(q, { orgId: l.organizationId, event: 'looked-over', jobId: l.jobId, actorId: CHECKER, summary: result.why ? `not looked over: ${result.why}` : `${result.checks.length} checks of the firm, ${open} do not fit` }, now)
      await letGoOn(q, l.organizationId, l.jobId, now)
    })
    return true
  }
}
