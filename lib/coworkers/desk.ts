/**
 * What the Coworkers page can do for the signed-in person: start a job, see their own jobs, stop one, and list
 * what is waiting for their yes. It runs in the web app, which has no tools and cannot carry anything out: the
 * separate worker does that, so a fault in one cannot act through the other.
 */
import type { CoworkerDb, Query } from './db'
import { jobFiles, type FileView } from './files'
import type { ActionRow } from './gate'
import { editableIn } from './edit-card'
import { limitsOf } from './limits'
import { namesFor } from './mates'
import type { Person } from './passkeys'
import type { Fit } from './second-look'
import type { CardNote } from './tools'
import { firstWords } from './title'
import { projectsOf, startJob, type StartInput, type StartResult } from './start'
import { UNDO_DAYS } from './undo'
import { actionName } from './visible'
import { CAN_CARRY_ON } from './words'


export interface JobLine { id: string; /** Short, for a list. */ title: string; goal: string; coworker: string; coworkerId: string; status: string; createdAt: Date; needsYes: number; lastWords: string | null }
export interface StepView { id: string; summary: string; status: string; reason: string | null; at: Date; coworker: string; coworkerId: string; tool: string; /** What the service said when it took it. */ proof: string | null; /** It can be taken back now. */ canUndo: boolean; undone: boolean }
export interface WaitingView {
  id: string; hash: string; jobId: string; goal: string; coworker: string; what: string; risk: string
  /** Set when a helper does it: what the coworker asked for, in its words. `goal` is always the person's own. */
  task: string | null
  /** The same thing was already asked for, done, or may have been done, in this job. */
  repeat: boolean
  /** Something else was already asked for, to one of the same people, in this job. */
  samePerson: boolean
  /** What a separate look said about it, seeing only the person's words and this action. Never a reason to skip reading the card. */
  fit: Fit | null; fitWhy: string | null
  /** What code found out: a new address, a day that does not fit their words. Warnings come first. */
  notes: CardNote[]
  /** Figures and dates in it that stand in nothing that was read and that the person never wrote: worked out, or made up. */
  nowhere: string[]
  /** Everything that will be used, in full. Nothing is shortened: a yes covers exactly this. */
  details: unknown
  /** Details whose words this person may change on the card. */
  mayEdit: string[]
  /** Details they changed already. */
  edited: string[]
  needsDevice: boolean; expiresAt: Date | null; askedBy: string
}
/** `read` is false while the coworker has not reached the person's message yet. */
export interface MessageView { id: string; role: 'person' | 'coworker' | 'note'; text: string; at: Date; read: boolean }
/** `limits`: what the person said must or must not be, word for word. They can take each one back. */
export interface JobView extends JobLine { limits: Array<{ id: string; quote: string }>; files: FileView[]; messages: MessageView[]; reason: string | null; answer: string | null; model: string | null; /** Stays on our own machines, and one line why this one. */ modelInside: boolean; modelWhy: string | null; steps: StepView[]; waiting: WaitingView[]; sawOutsideText: boolean
  /** It ended at a limit, not at a fault: the person can let it go on. */
  canCarryOn: boolean
  /** What had to be so at the end, each with the step that shows it. */
  shownBy: Array<{ what: string; step: string }>
}

class NoFiles extends Error {}

interface JobDb { id: string; title: string | null; goal: string; coworkerId: string; status: string; statusReason: string | null; answer: string | null; modelId: string | null; modelWhy?: string | null; createdAt: Date; sawOutsideText: boolean; shownBy?: Array<{ what: string; step: string }> | null; n?: bigint; lastWords?: string | null }
type WaitingDb = ActionRow & { goal: string; task: string | null; coworkerId: string; jobUserId: string; createdAt: Date }

type NameOf = (id: string) => string
const line = (j: JobDb, nameOf: NameOf): JobLine => ({ id: j.id, title: j.title ?? firstWords(j.goal), goal: j.goal, coworker: nameOf(j.coworkerId), coworkerId: j.coworkerId, status: j.status, createdAt: j.createdAt, needsYes: Number(j.n ?? 0), lastWords: j.lastWords ?? null })

/** This job and every helper under it. */
const TREE = `WITH RECURSIVE tree AS (
  SELECT "id","coworkerId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3
  UNION SELECT c."id", c."coworkerId" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1 AND NOT c."quiet")`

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

  async start(who: Person, input: Omit<StartInput, 'turn'>): Promise<StartResult> {
    return this.cfg.db.tx<StartResult>(async (q) => {
      const r = await startJob(q, who, input, new Date(this.now()))
      if (!r.ok && r.why === 'files-not-found') throw new NoFiles() // takes the new job back
      return r
    }).catch((e: unknown) => { if (e instanceof NoFiles) return { ok: false, why: 'files-not-found' as const }; throw e })
  }

  projects(who: Person): Promise<Array<{ id: string; name: string }>> {
    return this.cfg.db.tx((q) => projectsOf(q, who))
  }

  async jobs(who: Person): Promise<JobLine[]> {
    return this.cfg.db.tx(async (q) => {
      const nameOf = await namesFor(q, who.orgId)
      const rows = await q<JobDb>(
        `SELECT j.*, (WITH RECURSIVE t AS (SELECT j."id" UNION SELECT c."id" FROM "CoworkerJob" c JOIN t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
                     SELECT count(*) FROM "CoworkerAction" a JOIN t ON a."jobId" = t."id" WHERE a."organizationId" = $1 AND a."status" = 'waiting') AS n,
                (SELECT left(m."text", 160) FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" = j."id" AND m."role" = 'coworker' ORDER BY m."seq" DESC LIMIT 1) AS "lastWords"
         FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."userId" = $2 AND j."parentJobId" IS NULL AND j."checkId" IS NULL ORDER BY j."createdAt" DESC LIMIT 50`,
        who.orgId, who.userId,
      )
      return rows.map((j) => line(j, nameOf))
    })
  }

  /** Only the person who started it sees a job. */
  async job(who: Person, id: string): Promise<JobView | null> {
    return this.cfg.db.tx(async (q) => {
      const [j] = await q<JobDb & { modelName: string | null; inside: boolean | null }>(`SELECT j.*, m."name" AS "modelName", m."isPrivate" AS inside FROM "CoworkerJob" j LEFT JOIN LATERAL (SELECT x."name", x."isPrivate" FROM "CoworkerModel" x WHERE x."id" = j."modelId" AND x."organizationId" IN ($1, '*') ORDER BY (x."organizationId" = $1) DESC LIMIT 1) m ON true WHERE j."organizationId" = $1 AND j."id" = $2 AND j."userId" = $3 AND j."parentJobId" IS NULL`, who.orgId, id, who.userId)
      if (!j) return null
      const nameOf = await namesFor(q, who.orgId)
      const steps = await q<ActionRow & { createdAt: Date; coworkerId: string; proof: string | null; undone: string | null; back: boolean }>(
        `${TREE} SELECT a.*, t."coworkerId", a."wayBack" IS NOT NULL AND a."finishedAt" > $4::timestamptz AND NOT EXISTS (SELECT 1 FROM "CoworkerAction" p WHERE p."organizationId" = $1 AND p."id" = a."undoes" AND p."undoes" IS NOT NULL) AS back,
           (SELECT u."status" FROM "CoworkerAction" u WHERE u."organizationId" = $1 AND u."undoes" = a."id" AND u."againAt" IS NULL AND u."status" IN ('waiting','approved','running','done','unsure') LIMIT 1) AS undone FROM "CoworkerAction" a JOIN tree t ON a."jobId" = t."id" WHERE a."organizationId" = $1 AND NOT (a."tool" = 'team' AND a."action" IN ('collect','answer')) AND a."reason" IS DISTINCT FROM 'edited' ORDER BY a."createdAt", a."id" LIMIT 500`,
        who.orgId, id, who.userId, new Date(this.now() - UNDO_DAYS * 86_400_000).toISOString(),
      )
      const waiting = await waitingRows(q, who, id)
      const said = await q<{ id: string; role: MessageView['role'] | 'news'; text: string; turn: number | null; createdAt: Date }>(`SELECT * FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 ORDER BY "seq" LIMIT 1000`, who.orgId, id)
      return {
        files: await jobFiles(q, who.orgId, id),
        limits: await limitsOf(q, who.orgId, id),
        messages: said.map((m) => ({ id: m.id, role: m.role === 'news' ? 'note' : m.role, text: m.text, at: m.createdAt, read: m.role !== 'person' || m.turn !== null })),
        ...line(j, nameOf), needsYes: waiting.length, reason: j.statusReason, answer: j.answer, model: j.modelName ?? j.modelId, modelInside: j.inside === true, modelWhy: j.modelWhy ?? null, sawOutsideText: j.sawOutsideText, canCarryOn: j.status === 'stopped' && CAN_CARRY_ON.includes(j.statusReason ?? ''), shownBy: j.shownBy ?? [], waiting: waiting.map((a) => card(a, nameOf, who.userId)),
        steps: steps.map((s) => ({ id: s.id, summary: s.summary, status: s.status, reason: s.reason, at: s.createdAt, coworker: nameOf(s.coworkerId), coworkerId: s.coworkerId, tool: s.tool, proof: s.proof, canUndo: s.status === 'done' && s.back && (s.undone === null || s.undone === 'waiting'), undone: s.undone === 'done' })),
      }
    })
  }

  /** Everything waiting for this person, including what a colleague's job needs their senior yes for. */
  async waiting(who: Person): Promise<WaitingView[]> {
    return this.cfg.db.tx(async (q) => { const nameOf = await namesFor(q, who.orgId); return (await waitingRows(q, who, null)).map((a) => card(a, nameOf, who.userId)) })
  }
}

function waitingRows(q: Query, who: Person, jobId: string | null): Promise<WaitingDb[]> {
  return q<WaitingDb>(
    `${TREE} SELECT a.*, (WITH RECURSIVE up AS (SELECT j."id", j."parentJobId", j."goal" UNION SELECT p."id", p."parentJobId", p."goal" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1)
         SELECT "goal" FROM up WHERE "parentJobId" IS NULL) AS "goal", CASE WHEN j."parentJobId" IS NULL THEN NULL ELSE j."goal" END AS "task", j."coworkerId", j."userId" AS "jobUserId" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
     WHERE a."organizationId" = $1 AND a."status" = 'waiting' AND a."tool" <> 'team' AND ($2::text IS NULL OR a."jobId" IN (SELECT "id" FROM tree))
       AND ((a."seniorUserId" IS NULL AND j."userId" = $3) OR (a."seniorUserId" = $3 AND j."userId" <> $3)) ORDER BY a."createdAt" LIMIT 100`,
    who.orgId, jobId, who.userId,
  )
}

const card = (a: WaitingDb, nameOf: NameOf, userId: string): WaitingView => ({
  id: a.id, hash: a.hash, jobId: a.jobId, goal: a.goal, coworker: nameOf(a.coworkerId), what: actionName(a.tool, a.action), risk: a.risk, task: a.task, repeat: a.reason === 'repeat', samePerson: a.reason === 'same-person', fit: a.fit ?? null, fitWhy: a.fit === 'fits' ? null : a.fitWhy || null, notes: a.notes ?? [], nowhere: a.nowhere ?? [],
  details: a.args, mayEdit: a.jobUserId === userId && !a.undoes ? editableIn(a.tool, a.action, a.args) : [], edited: a.edited ?? [], needsDevice: a.needsStepUp, expiresAt: a.expiresAt, askedBy: a.jobUserId,
})
