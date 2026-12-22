/**
 * The gate: the only way any action happens. Every request is checked against the job ticket, stored and
 * recorded BEFORE it runs, then allowed, asked or refused. If the database is down, nothing runs.
 */
import { randomUUID } from 'node:crypto'

import { actionHash, canonicalJson, sha256Hex } from './canonical'
import type { CoworkerDb, Query } from './db'
import { LABELS, labelRank, parseLabel, type Label } from './labels'
import { decide } from './policy'
import { appendRecord, cutText } from './record'
import { REFUSALS, type RefusalId } from './refusals'
import { verifyTicket, type TicketClaims, type TicketKeys } from './ticket'
import { NotDoneError, type ActionDef, type Risk, type ToolContext, type ToolOutcome, type ToolRegistry } from './tools'

export interface GateConfig {
  db: CoworkerDb
  tools: ToolRegistry
  keys: TicketKeys
  now?: () => number
  /** How long a waiting question stays open (B09). */
  approvalTtlMs?: number
  toolTimeoutMs?: number
  /** Is this person still in the firm, with coworkers turned on? Asked before every step, so a leaver's jobs stop. */
  stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>
  /** Each coworker has its own tools. Without this every coworker may use every tool (tests only). */
  mayUse?: (coworkerId: string, tool: string, action: string, who: { orgId: string; userId: string }) => boolean | Promise<boolean>
}

export interface GateRequest {
  ticket: string
  tool: string
  action: string
  args: unknown
  /** The engine's own id for this step. Repeating it returns the first answer and never acts twice. */
  requestKey: string
}

export type GateAnswer =
  | { status: 'done'; actionId: string; result: unknown }
  | { status: 'waiting'; actionId: string; why: string }
  | { status: 'refused'; actionId: string | null; why: string; message: string }
  | { status: 'failed'; actionId: string; why: string }
  | { status: 'unsure'; actionId: string }

export interface JobRow {
  id: string
  organizationId: string
  userId: string
  projectId: string | null
  coworkerId: string
  status: string
  label: number
  sawOutsideText: boolean
  steps: number
  maxSteps: number
  deadlineAt: Date
}

export interface ActionRow {
  id: string
  organizationId: string
  jobId: string
  tool: string
  action: string
  risk: Risk
  args: unknown
  hash: string
  summary: string
  status: string
  reason: string | null
  needsStepUp: boolean
  seniorUserId: string | null
  expiresAt: Date | null
  result: unknown
  startedAt: Date | null
  approvedBy: string | null
}

export const DEFAULT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000
export const DEFAULT_TOOL_TIMEOUT_MS = 2 * 60 * 1000
const MAX_ARGS_CHARS = 256 * 1024
const MAX_RESULT_CHARS = 1024 * 1024
/** Actions may only start while a job is in one of these. */
const REQUEST_STATES = ['planning', 'working']
const EXECUTE_STATES = ['planning', 'working', 'waiting']

const hasEffect = (r: Risk): boolean => r === 'C' || r === 'S' || r === 'X'
const knownHash = (v: string): string => sha256Hex(`known.${v.trim()}`)

export class Gate {
  private readonly now: () => number
  private readonly approvalTtlMs: number
  private readonly toolTimeoutMs: number

  constructor(private readonly cfg: GateConfig) {
    this.now = cfg.now ?? Date.now
    this.approvalTtlMs = cfg.approvalTtlMs ?? DEFAULT_APPROVAL_TTL_MS
    this.toolTimeoutMs = cfg.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS
  }

  async request(req: GateRequest): Promise<GateAnswer> {
    const t = verifyTicket(req.ticket, 'gate', this.cfg.keys, this.now())
    if (!t.ok) return refusal(null, `ticket-${t.reason}`, 'This job is not signed in to Forge.')
    if (typeof req.requestKey !== 'string' || !/^[\w.:-]{1,200}$/.test(req.requestKey)) {
      return refusal(null, 'bad-request-key', 'The step has no valid id.')
    }
    const def = this.cfg.tools.find(String(req.tool), String(req.action))
    if (!def) return this.refuseUnstored(t.claims, req, 'unknown-action', 'That tool or action does not exist.')
    if (this.cfg.mayUse && !(await this.cfg.mayUse(t.claims.coworkerId, req.tool, req.action, { orgId: t.claims.orgId, userId: t.claims.userId }))) {
      return this.refuseUnstored(t.claims, req, 'not-your-tool', 'This coworker does not have that tool.')
    }
    const parsed = def.args.safeParse(req.args)
    if (!parsed.success) return this.refuseUnstored(t.claims, req, 'bad-arguments', shortIssues(parsed.error.issues))
    let text: string
    try {
      text = canonicalJson(parsed.data)
    } catch {
      return this.refuseUnstored(t.claims, req, 'bad-arguments', 'The details contain something that cannot be stored.')
    }
    if (text.length > MAX_ARGS_CHARS) return this.refuseUnstored(t.claims, req, 'too-large', 'The details are too long.')

    const step = await this.cfg.db.tx((q) => this.admit(q, t.claims, req, def, parsed.data))
    if ('answer' in step) return step.answer
    return this.run(step.action, step.job, def)
  }

  /** Stores and records the decision. Returns the action to run now, or the answer. */
  private async admit(
    q: Query, c: TicketClaims, req: GateRequest, def: ActionDef<unknown>, args: unknown,
  ): Promise<{ answer: GateAnswer } | { action: ActionRow; job: JobRow }> {
    const now = new Date(this.now())
    const job = await lockJob(q, c.orgId, c.jobId)
    if (!job || job.userId !== c.userId || job.projectId !== c.projectId || job.coworkerId !== c.coworkerId) {
      await appendRecord(q, { orgId: c.orgId, event: 'refused', jobId: c.jobId, actorId: c.coworkerId, summary: `ticket does not match the job: ${req.tool}.${req.action}` }, now)
      return { answer: refusal(null, 'ticket-does-not-match-job', 'This job is not signed in to Forge.') }
    }
    const hash = actionHash({ ...c, tool: req.tool, action: req.action, args })
    const [seen] = await q<ActionRow>(
      `SELECT * FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3`, c.orgId, c.jobId, req.requestKey,
    )
    if (seen) {
      if (seen.hash !== hash) return { answer: refusal(seen.id, 'request-key-reused', 'That step id was already used for something else.') }
      return { answer: answerOf(seen) }
    }
    const stopped = await this.blockedState(q, job, req.tool, now, REQUEST_STATES)
    if (stopped) {
      await appendRecord(q, { orgId: c.orgId, event: 'refused', jobId: job.id, actorId: c.coworkerId, summary: `${stopped.why}: ${req.tool}.${req.action}` }, now)
      return { answer: refusal(null, stopped.why, stopped.message) }
    }
    await q(`UPDATE "CoworkerJob" SET "steps" = "steps" + 1, "updatedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, c.orgId, job.id, now.toISOString())

    const rules = await matchRules(q, c.orgId, c.userId, req.tool, req.action, def.place?.(args) ?? null, now)
    const decision = decide({
      risk: def.risk,
      refusal: def.refuse?.(args) ?? null,
      label: LABELS[job.label] ?? 'private',
      sawOutsideText: job.sawOutsideText,
      outsideFirm: def.outsideFirm?.(args) ?? false,
      unknownOutgoing: await countUnknown(q, job, (def.outgoing?.(args) ?? []).map((o) => o.value)),
      allowRule: rules.allow,
      repeat: hasEffect(def.risk) && (await askedBefore(q, job, req.tool, req.action, args)),
      seniorUserId: rules.senior,
    })
    const status = decision.kind === 'allow' ? 'running' : decision.kind === 'ask' ? 'waiting' : 'refused'
    const action = await insertAction(q, {
      orgId: c.orgId, jobId: job.id, requestKey: req.requestKey, tool: req.tool, action: req.action, risk: def.risk, args, hash,
      summary: def.summary(args), status, reason: decision.why, now,
      needsStepUp: decision.kind === 'ask' && decision.needsStepUp,
      seniorUserId: decision.kind === 'ask' ? decision.seniorUserId : null,
      expiresAt: decision.kind === 'ask' ? new Date(now.getTime() + this.approvalTtlMs) : null,
    })
    const event = decision.kind === 'allow' ? 'started' : decision.kind === 'ask' ? 'asked' : 'refused'
    await appendRecord(q, { orgId: c.orgId, event, jobId: job.id, actionId: action.id, actorId: c.coworkerId, summary: `${req.tool}.${req.action}: ${action.summary} (${decision.why})`, contentHash: hash }, now)
    return decision.kind === 'allow' ? { action, job } : { answer: answerOf(action) }
  }

  /** Runs one action a person said yes to. Only one caller can win; everyone else gets the stored answer. */
  async executeApproved(orgId: string, actionId: string): Promise<GateAnswer> {
    const claim = await this.cfg.db.tx(async (q): Promise<{ answer: GateAnswer } | { action: ActionRow; job: JobRow; def: ActionDef<unknown> }> => {
      const now = new Date(this.now())
      const [ref] = await q<{ jobId: string }>(`SELECT "jobId" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2`, orgId, actionId)
      const job = ref ? await lockJob(q, orgId, ref.jobId) : null
      const action = job ? await lockAction(q, orgId, actionId) : null
      if (!job || !action) return { answer: refusal(null, 'not-found', 'That request does not exist.') }
      if (action.status !== 'approved') return { answer: answerOf(action) }
      const def = this.cfg.tools.find(action.tool, action.action)
      const blocked = await this.blockedState(q, job, action.tool, now, EXECUTE_STATES)
      const late = action.expiresAt !== null && now >= action.expiresAt
      const left = action.approvedBy !== null && !(await this.cfg.stillHere(q, orgId, action.approvedBy))
      if (!def || def.risk !== action.risk || blocked || late || left) {
        const why = late ? 'expired' : blocked?.why ?? (left ? 'person-left' : 'tool-changed')
        await setStatus(q, action, late ? 'expired' : 'cancelled', why, now)
        await appendRecord(q, { orgId, event: late ? 'expired' : 'cancelled', jobId: job.id, actionId, actorId: 'gate', summary: `${action.summary} (${why})`, contentHash: action.hash }, now)
        return { answer: refusal(actionId, why, 'Nothing was done. It needs a new yes.') }
      }
      await q(`UPDATE "CoworkerAction" SET "status" = 'running', "startedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, orgId, actionId, now.toISOString())
      await appendRecord(q, { orgId, event: 'started', jobId: job.id, actionId, actorId: job.coworkerId, summary: action.summary, contentHash: action.hash }, now)
      return { action, job, def }
    })
    if ('answer' in claim) return claim.answer
    return this.run(claim.action, claim.job, claim.def, true)
  }

  private async run(action: ActionRow, job: JobRow, def: ActionDef<unknown>, recheck = false): Promise<GateAnswer> {
    const abort = new AbortController()
    const ctx: ToolContext = {
      orgId: job.organizationId, userId: job.userId, projectId: job.projectId, coworkerId: job.coworkerId, jobId: job.id,
      actionId: action.id, idempotencyKey: action.id, signal: abort.signal,
    }
    let outcome: ToolOutcome
    let begun = false
    try {
      outcome = await withTimeout(this.toolTimeoutMs, abort, async () => {
        if (recheck && def.recheck && (await def.recheck(action.args, ctx)) !== 'same') throw new NotDoneError('changed-since-yes')
        if (abort.signal.aborted) throw new NotDoneError('timeout')
        begun = true
        return def.run(action.args, ctx)
      })
    } catch (err) {
      const notDone = err instanceof NotDoneError || !begun || !hasEffect(def.risk)
      const why = err instanceof NotDoneError ? err.message : err instanceof ToolTimeout ? 'timeout' : 'tool-error'
      return this.finish(action, job, notDone ? 'failed' : 'unsure', why, null)
    }
    const label = parseLabel(outcome.label)
    if (label === 'identity') return this.finish(action, job, 'refused', 'N07', null)
    let size: number
    try {
      size = canonicalJson(outcome.result).length
    } catch {
      size = Infinity
    }
    if (size > MAX_RESULT_CHARS) {
      // The action itself happened; only its answer cannot be kept.
      if (hasEffect(def.risk)) return this.finish(action, job, 'done', 'result-not-kept', { ...outcome, result: { note: 'done; the answer was too large or unusual to keep' } })
      return this.finish(action, job, 'failed', 'result-too-large', null)
    }
    return this.finish(action, job, 'done', null, outcome)
  }

  private async finish(
    action: ActionRow, job: JobRow, status: 'done' | 'failed' | 'unsure' | 'refused', why: string | null, outcome: ToolOutcome | null,
  ): Promise<GateAnswer> {
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const orgId = job.organizationId
      await lockJob(q, orgId, job.id)
      const current = await lockAction(q, orgId, action.id)
      // The clean-up may have closed it while the tool was still working; what is stored stands.
      if (!current || current.status !== 'running') return current ? answerOf(current) : refusal(action.id, 'not-found', 'That request no longer exists.')
      const result = outcome ? outcome.result : null
      if (outcome) {
        await q(
          `UPDATE "CoworkerJob" SET "label" = GREATEST("label", $3::smallint), "sawOutsideText" = "sawOutsideText" OR $4::boolean, "updatedAt" = $5::timestamptz
           WHERE "organizationId" = $1 AND "id" = $2`,
          orgId, job.id, labelRank(parseLabel(outcome.label)), outcome.outsideText ?? true, now.toISOString(),
        )
        await rememberKnown(q, orgId, job.id, outcome.known ?? [])
      }
      await setStatus(q, action, status, why, now, result)
      await appendRecord(q, { orgId, event: status, jobId: job.id, actionId: action.id, actorId: job.coworkerId, summary: why ? `${action.summary} (${why})` : action.summary, contentHash: action.hash }, now)
      return answerOf({ ...action, status, reason: why, result })
    })
  }

  private async blockedState(q: Query, job: JobRow, tool: string, now: Date, states: readonly string[]): Promise<{ why: string; message: string } | null> {
    if (!states.includes(job.status)) return { why: `job-${job.status}`, message: 'This job is not running.' }
    if (!(await this.cfg.stillHere(q, job.organizationId, job.userId))) return { why: 'person-left', message: 'The person this job belongs to can no longer use coworkers.' }
    if (now >= job.deadlineAt) return { why: 'job-out-of-time', message: 'This job has used its time.' }
    if (states === REQUEST_STATES && job.steps >= job.maxSteps) return { why: 'job-out-of-steps', message: 'This job has used all its steps.' }
    const off = await q(
      `SELECT 1 AS x FROM "CoworkerSwitch" WHERE "organizationId" IN ($1, '*')
         AND ("scope" = 'all' OR ("scope" = 'tool' AND "target" = $2) OR ("scope" = 'coworker' AND "target" = $3)) LIMIT 1`,
      job.organizationId, tool, job.coworkerId,
    )
    return off.length > 0 ? { why: 'switched-off', message: 'An admin has turned this off.' } : null
  }

  private async refuseUnstored(c: TicketClaims, req: GateRequest, why: string, message: string): Promise<GateAnswer> {
    await this.cfg.db.tx((q) =>
      appendRecord(q, { orgId: c.orgId, event: 'refused', jobId: c.jobId, actorId: c.coworkerId, summary: `${why}: ${String(req.tool).slice(0, 80)}.${String(req.action).slice(0, 80)}` }, new Date(this.now())),
    )
    return refusal(null, why, message)
  }

  /** Closes what time or a crash left open. Never repeats anything: an interrupted change or send becomes "not sure". */
  async sweep(orgId: string): Promise<{ expired: number; failed: number; unsure: number }> {
    const cutoff = new Date(this.now() - 2 * this.toolTimeoutMs).toISOString()
    const open = await this.cfg.db.tx((q) =>
      q<{ id: string; jobId: string }>(
        `SELECT "id", "jobId" FROM "CoworkerAction" WHERE "organizationId" = $1 AND
           (("status" IN ('waiting','approved') AND "expiresAt" <= $2::timestamptz) OR ("status" = 'running' AND "startedAt" <= $3::timestamptz))
         ORDER BY "jobId", "id" LIMIT 500`,
        orgId, new Date(this.now()).toISOString(), cutoff,
      ),
    )
    const count = { expired: 0, failed: 0, unsure: 0 }
    const broken: unknown[] = []
    for (const o of open) {
      const one = this.cfg.db.tx(async (q) => {
        const now = new Date(this.now())
        await lockJob(q, orgId, o.jobId)
        const a = await lockAction(q, orgId, o.id)
        if (!a) return
        const overdue = (a.status === 'waiting' || a.status === 'approved') && a.expiresAt !== null && now >= a.expiresAt
        const lost = a.status === 'running' && a.startedAt !== null && a.startedAt.toISOString() <= cutoff
        if (!overdue && !lost) return
        const to = overdue ? 'expired' : hasEffect(a.risk) ? 'unsure' : 'failed'
        await setStatus(q, a, to, overdue ? 'expired' : 'interrupted', now)
        await appendRecord(q, { orgId, event: to, jobId: a.jobId, actionId: a.id, actorId: 'gate', summary: a.summary, contentHash: a.hash }, now)
        count[to] += 1
      })
      // One that cannot be closed must not keep the others open.
      await one.catch((e: unknown) => broken.push(e))
    }
    if (broken.length > 0) throw new AggregateError(broken, `${broken.length} actions could not be closed`)
    return count
  }

  /** Asked by the runner before a job starts or goes on, so nothing is spent for someone who has left. */
  async personMayWork(orgId: string, userId: string): Promise<boolean> {
    return this.cfg.db.tx((q) => this.cfg.stillHere(q, orgId, userId))
  }

  /** Values the person typed, or attached, that may be used in addresses later. Called by Forge, never by the engine. */
  async rememberFromPerson(orgId: string, jobId: string, values: readonly string[]): Promise<void> {
    await this.cfg.db.tx((q) => rememberKnown(q, orgId, jobId, values))
  }
}

class ToolTimeout extends Error {}

async function withTimeout<T>(ms: number, abort: AbortController, fn: () => Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ToolTimeout('timeout'))
      abort.abort()
    }, ms)
  })
  try {
    return await Promise.race([fn(), limit])
  } finally {
    clearTimeout(timer)
  }
}

function refusal(actionId: string | null, why: string, message: string): GateAnswer {
  return { status: 'refused', actionId, why, message }
}

function shortIssues(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): string {
  return `Check: ${issues.slice(0, 5).map((i) => `${i.path.map(String).join('.') || 'details'} (${i.message})`).join('; ')}`.slice(0, 400)
}

function answerOf(a: Pick<ActionRow, 'id' | 'status' | 'reason' | 'result'>): GateAnswer {
  const why = a.reason ?? a.status
  switch (a.status) {
    case 'done':
      return { status: 'done', actionId: a.id, result: a.result }
    case 'waiting':
    case 'approved':
    case 'running':
      return { status: 'waiting', actionId: a.id, why }
    case 'failed':
      return { status: 'failed', actionId: a.id, why }
    case 'unsure':
      return { status: 'unsure', actionId: a.id }
    case 'refused':
      return refusal(a.id, why, why in REFUSALS ? `Never allowed: ${REFUSALS[why as RefusalId]}.` : 'Not allowed.')
    // Not "job-…": the person may have gone on with the job since, and then the coworker must simply hear of it.
    case 'cancelled':
      return refusal(a.id, a.reason === 'job-stopped' ? 'person-stopped' : why, 'The person stopped this step. Nothing was done.')
    default:
      return refusal(a.id, why, `The person's answer: ${a.status}. Nothing was done.`)
  }
}

/** `root` is the job the person started ($2 may be any helper in it); `family` is that job and every helper. */
export const JOB_FAMILY = `WITH RECURSIVE up AS (
    SELECT "id","parentJobId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2
    UNION SELECT p."id", p."parentJobId" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1
  ), root AS (SELECT "id" FROM up WHERE "parentJobId" IS NULL
  ), family AS (
    SELECT "id" FROM root UNION SELECT c."id" FROM "CoworkerJob" c JOIN family f ON c."parentJobId" = f."id" WHERE c."organizationId" = $1)`

export async function lockJob(q: Query, orgId: string, jobId: string): Promise<JobRow | null> {
  const [j] = await q<JobRow>(`SELECT * FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, orgId, jobId)
  return j ?? null
}

export async function lockAction(q: Query, orgId: string, id: string): Promise<ActionRow | null> {
  const [a] = await q<ActionRow>(`SELECT * FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, orgId, id)
  return a ?? null
}

export async function setStatus(q: Query, a: Pick<ActionRow, 'organizationId' | 'id'>, status: string, reason: string | null, now: Date, result: unknown = null): Promise<void> {
  await q(
    `UPDATE "CoworkerAction" SET "status" = $3, "reason" = COALESCE($4, "reason"), "finishedAt" = $5::timestamptz, "result" = $6::jsonb WHERE "organizationId" = $1 AND "id" = $2`,
    a.organizationId, a.id, status, reason, now.toISOString(), result === null || result === undefined ? null : JSON.stringify(result),
  )
}

interface NewAction {
  orgId: string; jobId: string; requestKey: string; tool: string; action: string; risk: Risk; args: unknown; hash: string
  summary: string; status: string; reason: string; needsStepUp: boolean; seniorUserId: string | null; expiresAt: Date | null; now: Date
}

async function insertAction(q: Query, a: NewAction): Promise<ActionRow> {
  const [row] = await q<ActionRow>(
    `INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","reason","needsStepUp","seniorUserId","expiresAt","createdAt","startedAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13::boolean,$14,$15::timestamptz,$16::timestamptz,$17::timestamptz) RETURNING *`,
    randomUUID(), a.orgId, a.jobId, a.requestKey, a.tool, a.action, a.risk, JSON.stringify(a.args), a.hash, cutText(a.summary, 2000), a.status, a.reason,
    a.needsStepUp, a.seniorUserId, a.expiresAt?.toISOString() ?? null, a.now.toISOString(), a.status === 'running' ? a.now.toISOString() : null,
  )
  if (!row) throw new Error('action was not stored')
  return row
}

async function matchRules(q: Query, orgId: string, userId: string, tool: string, action: string, place: string | null, now: Date): Promise<{ allow: boolean; senior: string | null }> {
  const rows = await q<{ kind: string; userId: string | null; place: string | null; seniorUserId: string | null }>(
    `SELECT "kind","userId","place","seniorUserId" FROM "CoworkerRule" WHERE "organizationId" = $1 AND "tool" = $2 AND "action" = $3
       AND "revokedAt" IS NULL AND ("expiresAt" IS NULL OR "expiresAt" > $4::timestamptz) ORDER BY "id"`,
    orgId, tool, action, now.toISOString(),
  )
  const senior = rows.find((r) => r.kind === 'senior' && (r.userId === null || r.userId === userId))
  return {
    allow: place !== null && rows.some((r) => r.kind === 'allow' && r.userId === userId && r.place === place),
    senior: senior?.seniorUserId ?? null,
  }
}

/** Same tool, action and details anywhere in this job or its helpers, unless it certainly did not happen. */
async function askedBefore(q: Query, job: JobRow, tool: string, action: string, args: unknown): Promise<boolean> {
  const rows = await q(
    `${JOB_FAMILY} SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM family) AND "tool" = $3 AND "action" = $4 AND "args" = $5::jsonb
       AND "status" IN ('waiting','approved','running','done','unsure') LIMIT 1`,
    job.organizationId, job.id, tool, action, JSON.stringify(args),
  )
  return rows.length > 0
}

async function countUnknown(q: Query, job: JobRow, values: readonly string[]): Promise<number> {
  if (values.length === 0) return 0
  const hashes = [...new Set(values.map(knownHash))]
  const known = await q<{ valueHash: string }>(
    `SELECT "valueHash" FROM "CoworkerKnownValue" WHERE "organizationId" = $1 AND "jobId" = $2 AND "valueHash" = ANY($3::text[])`,
    job.organizationId, job.id, hashes,
  )
  return hashes.length - known.length
}

export async function rememberKnown(q: Query, orgId: string, jobId: string, values: readonly string[]): Promise<void> {
  if (values.length === 0) return
  const hashes = [...new Set(values.slice(0, 1000).map(knownHash))]
  await q(
    `INSERT INTO "CoworkerKnownValue" ("organizationId","jobId","valueHash") SELECT $1, $2, h FROM unnest($3::text[]) AS h ON CONFLICT DO NOTHING`,
    orgId, jobId, hashes,
  )
}
