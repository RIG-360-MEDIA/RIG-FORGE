/**
 * The model door: the only way the engine reaches any AI model. It trusts the job ticket and Forge's own rows,
 * never the engine: the person's chosen model, the job's content label and the money left all come from the
 * database. The most a call could cost is set aside before it runs, so parallel calls cannot overspend.
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

import { canonicalJson, sha256Hex } from './canonical'
import type { CoworkerDb, Query } from './db'
import { JOB_FAMILY, lockJob, type JobRow } from './gate'
import { LABELS, modelMayRead } from './labels'
import type { FairQueue, QueueClass } from './queue'
import { appendRecord } from './record'
import { verifyTicket, type TicketClaims, type TicketKeys } from './ticket'

const toolCall = z.object({ id: z.string().min(1).max(200), name: z.string().min(1).max(200), args: z.string().max(300_000) }).strict()
const message = z.discriminatedUnion('role', [
  z.object({ role: z.literal('system'), text: z.string().max(200_000) }).strict(),
  z.object({ role: z.literal('user'), text: z.string().max(2_000_000) }).strict(),
  z.object({ role: z.literal('assistant'), text: z.string().max(2_000_000), toolCalls: z.array(toolCall).max(50).optional() }).strict(),
  z.object({ role: z.literal('tool'), callId: z.string().min(1).max(200), text: z.string().max(2_000_000) }).strict(),
])
const tool = z.object({ name: z.string().regex(/^[\w-]{1,64}$/), description: z.string().max(4000), parameters: z.record(z.string(), z.unknown()) }).strict()
const askSchema = z
  .object({ messages: z.array(message).min(1).max(2000), tools: z.array(tool).max(128).default([]), maxOutput: z.number().int().min(1).max(100_000) })
  .strict()

export type ModelAsk = z.input<typeof askSchema>
type Ask = z.output<typeof askSchema>
export type ModelMessage = z.infer<typeof message>

export interface ModelRow {
  organizationId: string
  id: string
  name: string
  remoteModel: string
  address: string
  keyRef: string | null
  isPrivate: boolean
  workAllowed: boolean
  paidNoTraining: boolean
  contextTokens: number
  maxOutput: number
  inMicros: bigint
  outMicros: bigint
  marks: string[]
  backupId: string | null
}

export interface ModelReply {
  text: string
  toolCalls: Array<{ id: string; name: string; args: string }>
  finish: 'stop' | 'length' | 'tool-calls' | 'other'
  tokensIn: number
  tokensOut: number
}
/** Talks to one model service. Throws on failure. */
export type ModelCaller = (model: ModelRow, ask: Ask, signal: AbortSignal) => Promise<ModelReply>

export type DoorRefusal =
  | `ticket-${string}` | 'bad-request' | 'ticket-does-not-match-job' | 'job-not-active' | 'switched-off' | 'no-model-chosen' | 'model-not-available'
  | 'not-tested-for-tools' | 'identity-content' | 'private-content' | 'work-content-not-allowed' | 'too-long' | 'money-limit' | 'request-key-reused' | 'still-running'
export type DoorAnswer =
  | { ok: true; reply: ModelReply; modelId: string; /** Set when the chosen model failed and an allowed backup answered. */ movedFrom?: string; nearLimit: boolean }
  | { ok: false; why: DoorRefusal | 'model-failed'; message: string }

export interface DoorConfig {
  db: CoworkerDb
  keys: TicketKeys
  call: ModelCaller
  /** The waiting line for a model's machine. Outside services have none. */
  queueFor?: (model: ModelRow) => FairQueue | null
  now?: () => number
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000
const ACTIVE = ['planning', 'working']
const WARN_AT = { part: BigInt(8), of: BigInt(10) }

const MESSAGES: Partial<Record<string, string>> = {
  'private-content': 'This job holds private content, so only models on our own machines can be used.',
  'identity-content': 'This job holds an identity document. No model may read it.',
  'work-content-not-allowed': 'Your firm has not allowed this outside model for project content.',
  'money-limit': 'The spending limit is reached. A person must raise it or stop the job.',
  'too-long': 'This is more than the model can read at once.',
}
const no = (why: DoorRefusal | 'model-failed'): DoorAnswer & { ok: false } => ({ ok: false, why, message: MESSAGES[why] ?? 'The model could not be used.' })

/** One token is at least one byte in every model we offer, so bytes are a safe upper limit for cost. */
export function mostTokens(ask: Ask): number {
  return Buffer.byteLength(JSON.stringify([ask.messages, ask.tools]), 'utf8')
}
/** Closer guess, used only to refuse text that clearly cannot fit. English is about 4 bytes a token, Hindi about 3. */
const likelyTokens = (ask: Ask): number => Math.ceil(mostTokens(ask) / 5)

function costOf(m: ModelRow, tokensIn: number, tokensOut: number): bigint {
  const raw = BigInt(m.inMicros) * BigInt(tokensIn) + BigInt(m.outMicros) * BigInt(tokensOut)
  return (raw + BigInt(999)) / BigInt(1000)
}

interface Admitted {
  callId: string
  model: ModelRow
  job: JobRow
  nearLimit: boolean
}

export class ModelDoor {
  private readonly now: () => number

  constructor(private readonly cfg: DoorConfig) {
    this.now = cfg.now ?? Date.now
  }

  async ask(ticket: string, requestKey: string, input: unknown, kind: QueueClass = 'coworker'): Promise<DoorAnswer> {
    const t = verifyTicket(ticket, 'model-door', this.cfg.keys, this.now())
    if (!t.ok) return no(`ticket-${t.reason}`)
    const parsed = askSchema.safeParse(input)
    if (!parsed.success || !/^[\w.:-]{1,200}$/.test(String(requestKey))) return no('bad-request')

    const first = await this.admit(t.claims, requestKey, parsed.data, null)
    if (!('callId' in first)) return first
    const answer = await this.run(first, parsed.data, kind)
    if (answer.ok || answer.why !== 'model-failed' || !first.model.backupId) return answer
    // M08: only a backup the list names, checked from the start like any other model.
    const second = await this.admit(t.claims, requestKey, parsed.data, first.model)
    if (!('callId' in second)) return answer
    const moved = await this.run(second, parsed.data, kind)
    return moved.ok ? { ...moved, movedFrom: first.model.id } : answer
  }

  private async admit(c: TicketClaims, requestKey: string, ask: Ask, failed: ModelRow | null): Promise<Admitted | DoorAnswer> {
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const job = (await lockJob(q, c.orgId, c.jobId)) as (JobRow & { modelId?: string | null }) | null
      if (!job || job.userId !== c.userId || job.projectId !== c.projectId || job.coworkerId !== c.coworkerId) return no('ticket-does-not-match-job')
      if (!ACTIVE.includes(job.status) || now >= job.deadlineAt) return no('job-not-active')
      const requestHash = sha256Hex(canonicalJson({ v: 1, ask: JSON.parse(JSON.stringify(ask)) }))
      // A step keeps its first answer, whichever model gave it: the person may have changed the model since.
      const [seen] = await q<{ requestHash: string; status: string; answer: ModelReply | null; modelId: string }>(
        `SELECT "requestHash","status","answer","modelId" FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3
         ORDER BY ("status" = 'done') DESC, ("status" = 'running') DESC LIMIT 1`,
        c.orgId, job.id, requestKey,
      )
      if (seen && seen.requestHash !== requestHash) return no('request-key-reused')
      if (seen?.status === 'done' && seen.answer) return { ok: true, reply: seen.answer, modelId: seen.modelId, nearLimit: false }
      if (seen?.status === 'running') return no('still-running')

      const wanted = failed ? failed.backupId : job.modelId
      if (!wanted) return no('no-model-chosen')
      const model = await findModel(q, c.orgId, wanted)
      if (!model) return no('model-not-available')
      if (await isOff(q, job, model.id)) return no('switched-off')

      const why = refusalFor(job, model, ask, failed)
      if (why) {
        await appendRecord(q, { orgId: c.orgId, event: 'model-refused', jobId: job.id, actorId: c.coworkerId, summary: `${model.id}: ${why}` }, now)
        return no(why)
      }
      const reserve = costOf(model, mostTokens(ask), ask.maxOutput)
      const money = await checkMoney(q, job, reserve, now)
      if (!money.ok) {
        await appendRecord(q, { orgId: c.orgId, event: 'model-refused', jobId: job.id, actorId: c.coworkerId, summary: `${model.id}: money-limit (${money.scope})` }, now)
        return no('money-limit')
      }
      const callId = randomUUID()
      // A failed try of the same step is replaced, but what it may have cost stays counted.
      await q(
        `UPDATE "CoworkerModelCall" SET "requestKey" = "requestKey" || '#' || "id" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3 AND "modelId" = $4 AND "status" = 'failed'`,
        c.orgId, job.id, requestKey, model.id,
      )
      await q(
        `INSERT INTO "CoworkerModelCall" ("id","organizationId","jobId","userId","requestKey","requestHash","modelId","status","reservedMicros","createdAt")
         VALUES ($1,$2,$3,$4,$5,$6,$7,'running',$8::bigint,$9::timestamptz)`,
        callId, c.orgId, job.id, job.userId, requestKey, requestHash, model.id, reserve, now.toISOString(),
      )
      await appendRecord(q, { orgId: c.orgId, event: 'model-asked', jobId: job.id, actionId: callId, actorId: c.coworkerId, summary: `${model.id} (${LABELS[job.label]})${failed ? `, backup for ${failed.id}` : ''}`, contentHash: requestHash }, now)
      return { callId, model, job, nearLimit: money.near }
    })
  }

  private async run(a: Admitted, ask: Ask, kind: QueueClass): Promise<DoorAnswer> {
    const signal = AbortSignal.timeout(this.cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const queue = this.cfg.queueFor?.(a.model) ?? null
    let sent = false
    const work = (): Promise<ModelReply> => {
      sent = true
      return Promise.race([this.cfg.call(a.model, ask, signal), aborted(signal)])
    }
    let reply: ModelReply
    try {
      reply = queue ? await queue.run({ kind, orgId: a.job.organizationId, userId: a.job.userId }, signal, work) : await work()
    } catch (e) {
      // Never sent: free. Sent and failed: we cannot know, so the full amount stays counted.
      await this.settle(a, 'failed', sent ? null : BigInt(0), null, e instanceof Error ? e.name : 'error')
      return no('model-failed')
    }
    await this.settle(a, 'done', costOf(a.model, reply.tokensIn, reply.tokensOut), reply, null)
    return { ok: true, reply, modelId: a.model.id, nearLimit: a.nearLimit }
  }

  private async settle(a: Admitted, status: 'done' | 'failed', cost: bigint | null, reply: ModelReply | null, reason: string | null): Promise<void> {
    await this.cfg.db.tx((q) =>
      q(
        `UPDATE "CoworkerModelCall" SET "status" = $3, "costMicros" = $4::bigint, "tokensIn" = $5::int, "tokensOut" = $6::int, "answer" = $7::jsonb, "reason" = $8, "finishedAt" = $9::timestamptz
         WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'running'`,
        a.job.organizationId, a.callId, status, cost, reply?.tokensIn ?? null, reply?.tokensOut ?? null, reply ? JSON.stringify(reply) : null, reason, new Date(this.now()).toISOString(),
      ),
    )
  }

  /** Closes calls left "running" by a crash. Their full reserved amount stays counted. */
  async sweep(orgId: string): Promise<number> {
    const cutoff = new Date(this.now() - 2 * (this.cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS)).toISOString()
    const rows = await this.cfg.db.tx((q) =>
      q(`UPDATE "CoworkerModelCall" SET "status" = 'failed', "reason" = 'interrupted' WHERE "organizationId" = $1 AND "status" = 'running' AND "createdAt" < $2::timestamptz RETURNING "id"`, orgId, cutoff),
    )
    return rows.length
  }
}

function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true }))
}

function refusalFor(job: JobRow, m: ModelRow, ask: Ask, failed: ModelRow | null): DoorRefusal | null {
  // A backup outside our machines never stands in for a private model, whatever the content (M08).
  if (failed?.isPrivate && !m.isPrivate) return 'private-content'
  const read = modelMayRead(LABELS[job.label] ?? 'identity', m)
  if (!read.ok) return read.reason
  if (ask.tools.length > 0 && !m.marks.includes('tools')) return 'not-tested-for-tools'
  if (ask.maxOutput > m.maxOutput || likelyTokens(ask) + ask.maxOutput > m.contextTokens) return 'too-long'
  return null
}

/** The firm's own entry wins over RIG's shared one. */
async function findModel(q: Query, orgId: string, id: string): Promise<ModelRow | null> {
  const rows = await q<ModelRow & { enabled: boolean }>(
    `SELECT * FROM "CoworkerModel" WHERE "id" = $2 AND "organizationId" IN ($1, '*') ORDER BY ("organizationId" = $1) DESC LIMIT 1`, orgId, id,
  )
  return rows[0]?.enabled ? rows[0] : null
}

async function isOff(q: Query, job: JobRow, modelId: string): Promise<boolean> {
  const rows = await q(
    `SELECT 1 AS x FROM "CoworkerSwitch" WHERE "organizationId" IN ($1, '*')
       AND ("scope" = 'all' OR ("scope" = 'coworker' AND "target" = $2) OR ("scope" = 'tool' AND "target" = $3)) LIMIT 1`,
    job.organizationId, job.coworkerId, `model:${modelId}`,
  )
  return rows.length > 0
}

type Money = { ok: true; near: boolean } | { ok: false; scope: string }

async function checkMoney(q: Query, job: JobRow, reserve: bigint, now: Date): Promise<Money> {
  if (reserve === BigInt(0)) return { ok: true, near: false }
  // One at a time per firm, until this reservation is stored.
  await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7202))::text`, `coworker-money:${job.organizationId}`)
  const limits = await q<{ scope: string; limitMicros: bigint }>(
    `${JOB_FAMILY} SELECT DISTINCT ON ("scope") "scope", "limitMicros" FROM "CoworkerBudget" WHERE "organizationId" = $1
       AND (("scope" = 'job' AND ("target" = '*' OR "target" IN (SELECT "id" FROM root))) OR ("scope" = 'user' AND "target" IN ($3,'*')) OR ("scope" = 'firm' AND "target" = '*'))
     ORDER BY "scope", ("target" <> '*') DESC`,
    job.organizationId, job.id, job.userId,
  )
  // No limit set means no paid model: spending is off until an admin decides.
  if (!limits.some((l) => l.scope === 'firm')) return { ok: false, scope: 'no firm limit set' }
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
  const [spent] = await q<{ job: bigint; user: bigint; firm: bigint }>(
    `${JOB_FAMILY} SELECT COALESCE(SUM(x) FILTER (WHERE "jobId" IN (SELECT "id" FROM family)), 0)::bigint AS "job",
            COALESCE(SUM(x) FILTER (WHERE "userId" = $3 AND "createdAt" >= $4::timestamptz), 0)::bigint AS "user",
            COALESCE(SUM(x) FILTER (WHERE "createdAt" >= $4::timestamptz), 0)::bigint AS "firm"
     FROM (SELECT "jobId","userId","createdAt", COALESCE("costMicros","reservedMicros") AS x FROM "CoworkerModelCall" WHERE "organizationId" = $1) s`,
    job.organizationId, job.id, job.userId, month,
  )
  let near = false
  for (const l of limits) {
    const total = BigInt(spent?.[l.scope as 'job' | 'user' | 'firm'] ?? 0) + reserve
    if (total > BigInt(l.limitMicros)) return { ok: false, scope: l.scope }
    if (total * WARN_AT.of >= BigInt(l.limitMicros) * WARN_AT.part) near = true
  }
  return { ok: true, near }
}
