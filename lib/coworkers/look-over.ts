/**
 * The worker's side of a firm's own checks. When a job has finished a file or an answer that a check is for, a reader that
 * did not make it gets only that one thing and the checks, through the model door. It has no tools and changes nothing; what
 * it finds goes to the person.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { keepText } from './files'
import { lookOverAsk, outcomesIn, TYPE_OF, type LookedOver, type OneCheck, type ThingKind } from './look-over-words'
import type { ModelDoor } from './model-door'
import type { OfficeAnswer, OfficeWork } from './office'
import { appendRecord } from './record'
import { issueTicket, type TicketKeys } from './ticket'
import { CHECKER } from './tools-check'

const LOST_MS = 45 * 60_000
const MOST_TRIES = 3
/** Work that was finished longer ago is left alone, also when a check is turned on today. */
const FRESH_MS = 24 * 3_600_000
/** A shorter answer is only a word in passing. */
const LEAST_ANSWER = 200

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

/** Files and answers of jobs that rest now, for which a check is on and which nobody has looked over. `$1` now, `$2` oldest, `$3` shortest answer. */
const NEXT = `WITH "on" AS (SELECT "organizationId", k AS "kind", min("acceptedAt") AS "since" FROM "CoworkerFirmCheck", unnest("kinds") k WHERE "status" = 'on' GROUP BY 1, 2),
  "rests" AS (SELECT j.* FROM "CoworkerJob" j WHERE j."organizationId" IN (SELECT "organizationId" FROM "on") AND j."parentJobId" IS NULL AND j."checkId" IS NULL AND j."status" IN ('done','waiting') AND j."updatedAt" > $2::timestamptz),
  "things" AS (
    SELECT j."organizationId", j."userId", j."id" AS "jobId", o."kind", f."id" AS "target", f."name", f."createdAt" FROM "rests" j JOIN "CoworkerFile" f ON f."organizationId" = j."organizationId" AND f."jobId" = j."id" AND f."source" = 'coworker'
      JOIN "on" o ON o."organizationId" = j."organizationId" AND f."type" = CASE o."kind" WHEN 'word' THEN 'docx' WHEN 'pdf' THEN 'pdf' WHEN 'excel' THEN 'xlsx' WHEN 'slides' THEN 'pptx' END AND f."createdAt" >= o."since"
      WHERE NOT EXISTS (SELECT 1 FROM "CoworkerFile" n WHERE n."organizationId" = f."organizationId" AND n."jobId" = f."jobId" AND n."source" = 'coworker' AND n."name" = f."name" AND n."no" > f."no")
    UNION ALL
    SELECT j."organizationId", j."userId", j."id", 'answer', m."id", left(m."text", 80), m."createdAt" FROM "rests" j JOIN "on" o ON o."organizationId" = j."organizationId" AND o."kind" = 'answer'
      JOIN LATERAL (SELECT * FROM "CoworkerMessage" x WHERE x."organizationId" = j."organizationId" AND x."jobId" = j."id" AND x."role" = 'coworker' ORDER BY x."seq" DESC LIMIT 1) m ON length(m."text") >= $3::int AND m."createdAt" >= o."since"
      WHERE j."status" = 'done')
  INSERT INTO "CoworkerLookOver" ("id","organizationId","userId","jobId","kind","target","name","startedAt")
  SELECT gen_random_uuid()::text, t."organizationId", t."userId", t."jobId", t."kind", t."target", t."name", $1::timestamptz FROM "things" t
    WHERE NOT EXISTS (SELECT 1 FROM "CoworkerLookOver" l WHERE l."organizationId" = t."organizationId" AND l."target" = t."target") ORDER BY t."createdAt" LIMIT 1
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
    const [next] = await q<Row>(NEXT, now.toISOString(), new Date(now.getTime() - FRESH_MS).toISOString(), LEAST_ANSWER)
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
    const checks = await this.cfg.db.tx((q) => q<OneCheck>(`SELECT "id","name","level","onlyFor","text" FROM "CoworkerFirmCheck" WHERE "organizationId" = $1 AND "status" = 'on' AND $2 = ANY("kinds") ORDER BY "createdAt", "id"`, l.organizationId, l.kind))
    if (checks.length === 0) return none('not-read')
    const text = await this.words(l)
    if (text === null || text.replace(/\[(page|sheet|slide) [^\]\n]*\]|\((?:no text on this page|most of this page is|an empty page|a drawing made of lines)[^)]*\)/g, '').trim() === '') return none('no-words')
    const { ask, whole } = lookOverAsk({ kind: l.kind, name: l.name, text }, checks)
    const who = { orgId: l.organizationId, userId: l.userId, projectId: job.projectId, coworkerId: CHECKER, jobId: job.id }
    const said = await this.cfg.door.ask(issueTicket(who, 'model-door', this.cfg.keys, this.now()), 'look-over', ask, 'coworker', AbortSignal.timeout(LOST_MS))
    if (!said.ok) { if (said.why === 'model-away' || said.why === 'model-failed') throw new Error(`the reader did not answer: ${said.why}`); return none(said.why) }
    const found = outcomesIn(said.reply.text, text, whole, checks)
    if (!found) throw new Error('the reader gave no clear answer')
    return { why: null, whole, checks: found }
  }

  /** The words of the thing: kept already, or taken out once in the locked box. */
  private async words(l: Row): Promise<string | null> {
    if (l.kind === 'answer') return (await this.cfg.db.tx((q) => q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "id" = $3`, l.organizationId, l.jobId, l.target)))[0]?.text ?? null
    const [f] = await this.cfg.db.tx((q) => q<{ bytes: Uint8Array; text: string | null }>(`SELECT "bytes","text" FROM "CoworkerFile" WHERE "organizationId" = $1 AND "jobId" = $2 AND "id" = $3`, l.organizationId, l.jobId, l.target))
    if (!f || f.text !== null) return f?.text ?? null
    const r = await this.cfg.office.open({ do: 'read', type: TYPE_OF[l.kind] as 'pdf', bytes: Buffer.from(f.bytes) })
    if (!r.ok) return null
    const text = String(r.value.text).replaceAll('\u0000', '')
    await this.cfg.db.tx((q) => keepText(q, l.organizationId, l.target, text, Array.isArray(r.value.notes) ? r.value.notes.map(String) : []))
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
    })
    return true
  }
}
