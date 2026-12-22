/**
 * What the Coworkers page can do for the signed-in person: start a job, see their own jobs, stop one, and list
 * what is waiting for their yes. It runs in the web app, which has no tools and cannot carry anything out: the
 * separate worker does that, so a fault in one cannot act through the other.
 */
import { randomUUID } from 'node:crypto'

import { typedAddresses } from './chat'
import type { CoworkerDb, Query } from './db'
import { attach, jobFiles, type FileView } from './files'
import { rememberKnown, type ActionRow } from './gate'
import { labelOfTyped, labelRank } from './labels'
import type { Person } from './passkeys'
import { findCoworker, nameOf } from './people'
import { appendRecord } from './record'
import { actionName } from './visible'

export const MAX_GOAL = 8000
const MAX_OPEN_JOBS = 20
const JOB_DAYS = 7
/** For the whole job, helpers included. */
const JOB_STEPS = 200
const OPEN = ['queued', 'planning', 'working', 'waiting', 'paused']

export interface JobLine { id: string; goal: string; coworker: string; coworkerId: string; status: string; createdAt: Date; needsYes: number; lastWords: string | null }
export interface StepView { id: string; summary: string; status: string; reason: string | null; at: Date; coworker: string; coworkerId: string; tool: string }
export interface WaitingView {
  id: string; hash: string; jobId: string; goal: string; coworker: string; what: string; risk: string
  /** Set when a helper does it: what the coworker asked for, in its words. `goal` is always the person's own. */
  task: string | null
  /** The same thing was already asked for, done, or may have been done, in this job. */
  repeat: boolean
  /** Everything that will be used, in full. Nothing is shortened: a yes covers exactly this. */
  details: unknown
  needsDevice: boolean; expiresAt: Date | null; askedBy: string
}
/** `read` is false while the coworker has not reached the person's message yet. */
export interface MessageView { id: string; role: 'person' | 'coworker' | 'note'; text: string; at: Date; read: boolean }
export interface JobView extends JobLine { files: FileView[]; messages: MessageView[]; reason: string | null; answer: string | null; model: string | null; steps: StepView[]; waiting: WaitingView[]; sawOutsideText: boolean }
export type StartFailure = 'no-such-coworker' | 'no-such-model' | 'too-many-jobs' | 'empty' | 'files-not-found'

class NoFiles extends Error {}

interface JobDb { id: string; goal: string; coworkerId: string; status: string; statusReason: string | null; answer: string | null; modelId: string | null; createdAt: Date; sawOutsideText: boolean; n?: bigint; lastWords?: string | null }
type WaitingDb = ActionRow & { goal: string; task: string | null; coworkerId: string; jobUserId: string; createdAt: Date }

const line = (j: JobDb): JobLine => ({ id: j.id, goal: j.goal, coworker: nameOf(j.coworkerId), coworkerId: j.coworkerId, status: j.status, createdAt: j.createdAt, needsYes: Number(j.n ?? 0), lastWords: j.lastWords ?? null })

/** This job and every helper under it. */
const TREE = `WITH RECURSIVE tree AS (
  SELECT "id","coworkerId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3
  UNION SELECT c."id", c."coworkerId" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)`

export class Desk {
  private readonly now: () => number

  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) {
    this.now = cfg.now ?? Date.now
  }

  async models(orgId: string): Promise<Array<{ id: string; name: string; private: boolean }>> {
    const rows = await this.cfg.db.tx((q) =>
      q<{ id: string; name: string; isPrivate: boolean }>(`SELECT "id","name","isPrivate" FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') AND "enabled" ORDER BY "isPrivate" DESC, "name"`, orgId),
    )
    return rows.map((m) => ({ id: m.id, name: m.name, private: m.isPrivate }))
  }

  async start(who: Person, input: { goal: string; coworkerId: string; modelId: string; files?: readonly string[] }): Promise<{ ok: true; id: string } | { ok: false; why: StartFailure }> {
    const goal = input.goal.trim()
    if (goal === '' || goal.length > MAX_GOAL) return { ok: false, why: 'empty' }
    if (!findCoworker(input.coworkerId)) return { ok: false, why: 'no-such-coworker' }
    const files = input.files ?? []
    return this.cfg.db.tx<{ ok: true; id: string } | { ok: false; why: StartFailure }>(async (q) => {
      await q(`SELECT pg_advisory_xact_lock(7205, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
      const model = await q(`SELECT 1 AS x FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') AND "id" = $2 AND "enabled"`, who.orgId, input.modelId)
      if (model.length === 0) return { ok: false, why: 'no-such-model' }
      const open = await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND "status" = ANY($3::text[])`, who.orgId, who.userId, OPEN)
      if (open.length >= MAX_OPEN_JOBS) return { ok: false, why: 'too-many-jobs' }
      const id = randomUUID()
      const now = new Date(this.now())
      await q(
        `INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","modelId","createdAt","updatedAt","deadlineAt","label","maxSteps")
         VALUES ($1,$2,$3,$4,$5,'queued',$6,$7::timestamptz,$7::timestamptz,$8::timestamptz,$9::smallint,$10::int)`,
        id, who.orgId, who.userId, input.coworkerId, goal, input.modelId, now.toISOString(), new Date(now.getTime() + JOB_DAYS * 86_400_000).toISOString(), labelRank(files.length > 0 ? 'private' : labelOfTyped(goal)), JOB_STEPS,
      )
      if (!(await attach(q, who, id, null, files))) throw new NoFiles() // takes the new job back
      await rememberKnown(q, who.orgId, id, typedAddresses(goal))
      await appendRecord(q, { orgId: who.orgId, event: 'job-started', jobId: id, actorId: who.userId, summary: goal }, now)
      return { ok: true, id }
    }).catch((e: unknown) => { if (e instanceof NoFiles) return { ok: false, why: 'files-not-found' as const }; throw e })
  }

  async jobs(who: Person): Promise<JobLine[]> {
    const rows = await this.cfg.db.tx((q) =>
      q<JobDb>(
        `SELECT j.*, (WITH RECURSIVE t AS (SELECT j."id" UNION SELECT c."id" FROM "CoworkerJob" c JOIN t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
                     SELECT count(*) FROM "CoworkerAction" a JOIN t ON a."jobId" = t."id" WHERE a."organizationId" = $1 AND a."status" = 'waiting') AS n,
                (SELECT left(m."text", 160) FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" = j."id" AND m."role" = 'coworker' ORDER BY m."seq" DESC LIMIT 1) AS "lastWords"
         FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."userId" = $2 AND j."parentJobId" IS NULL ORDER BY j."createdAt" DESC LIMIT 50`,
        who.orgId, who.userId,
      ),
    )
    return rows.map(line)
  }

  /** Only the person who started it sees a job. */
  async job(who: Person, id: string): Promise<JobView | null> {
    return this.cfg.db.tx(async (q) => {
      const [j] = await q<JobDb & { modelName: string | null }>(`SELECT j.*, (SELECT m."name" FROM "CoworkerModel" m WHERE m."id" = j."modelId" AND m."organizationId" IN ($1, '*') LIMIT 1) AS "modelName" FROM "CoworkerJob" j WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL`, who.orgId, id, who.userId)
      if (!j) return null
      const steps = await q<ActionRow & { createdAt: Date; coworkerId: string }>(
        `${TREE} SELECT a.*, t."coworkerId" FROM "CoworkerAction" a JOIN tree t ON a."jobId" = t."id" WHERE a."organizationId" = $1 AND NOT (a."tool" = 'team' AND a."action" = 'collect') ORDER BY a."createdAt", a."id" LIMIT 500`,
        who.orgId, id, who.userId,
      )
      const waiting = await waitingRows(q, who, id)
      const said = await q<{ id: string; role: MessageView['role']; text: string; turn: number | null; createdAt: Date }>(`SELECT * FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 ORDER BY "seq" LIMIT 1000`, who.orgId, id)
      return {
        files: await jobFiles(q, who.orgId, id),
        messages: said.map((m) => ({ id: m.id, role: m.role, text: m.text, at: m.createdAt, read: m.role !== 'person' || m.turn !== null })),
        ...line(j), needsYes: waiting.length, reason: j.statusReason, answer: j.answer, model: j.modelName ?? j.modelId, sawOutsideText: j.sawOutsideText, waiting: waiting.map(card),
        steps: steps.map((s) => ({ id: s.id, summary: s.summary, status: s.status, reason: s.reason, at: s.createdAt, coworker: nameOf(s.coworkerId), coworkerId: s.coworkerId, tool: s.tool })),
      }
    })
  }

  /** Everything waiting for this person, including what a colleague's job needs their senior yes for. */
  async waiting(who: Person): Promise<WaitingView[]> {
    return (await this.cfg.db.tx((q) => waitingRows(q, who, null))).map(card)
  }
}

function waitingRows(q: Query, who: Person, jobId: string | null): Promise<WaitingDb[]> {
  return q<WaitingDb>(
    `${TREE} SELECT a.*, (WITH RECURSIVE up AS (SELECT j."id", j."parentJobId", j."goal" UNION SELECT p."id", p."parentJobId", p."goal" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1)
         SELECT "goal" FROM up WHERE "parentJobId" IS NULL) AS "goal", CASE WHEN j."parentJobId" IS NULL THEN NULL ELSE j."goal" END AS "task", j."coworkerId", j."userId" AS "jobUserId" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
     WHERE a."organizationId" = $1 AND a."status" = 'waiting' AND ($2::text IS NULL OR a."jobId" IN (SELECT "id" FROM tree))
       AND ((a."seniorUserId" IS NULL AND j."userId" = $3) OR (a."seniorUserId" = $3 AND j."userId" <> $3)) ORDER BY a."createdAt" LIMIT 100`,
    who.orgId, jobId, who.userId,
  )
}

const card = (a: WaitingDb): WaitingView => ({
  id: a.id, hash: a.hash, jobId: a.jobId, goal: a.goal, coworker: nameOf(a.coworkerId), what: actionName(a.tool, a.action), risk: a.risk, task: a.task, repeat: a.reason === 'repeat',
  details: a.args, needsDevice: a.needsStepUp, expiresAt: a.expiresAt, askedBy: a.jobUserId,
})
