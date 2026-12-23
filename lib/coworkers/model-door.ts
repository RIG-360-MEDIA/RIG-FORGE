/**
 * The model door: the only way the engine reaches any AI model. It trusts the job ticket and Forge's own rows,
 * never the engine: the person's chosen model, the job's content label and the money left all come from the
 * database. The most a call could cost is set aside before it runs, so parallel calls cannot overspend.
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

import { canonicalJson, sha256Hex } from './canonical'
import type { CoworkerDb, Query } from './db'
import { lockJob, type JobRow } from './gate'
import { JOB_FAMILY } from './job-family'
import { LABELS, modelMayRead } from './labels'
import { opensAt, type Hours } from './model-hours'
import { modelSettings, THINK, thinkingRoom, type ModelSettings } from './model-settings'
import { cutShort, type ModelSizes } from './model-size'
import { QueueFullError, type FairQueue, type QueueClass } from './queue'
import { appendRecord } from './record'
import { verifyTicket, type TicketClaims, type TicketKeys } from './ticket'
import { TITLE_KEY } from './title'

const toolCall = z.object({ id: z.string().min(1).max(200), name: z.string().min(1).max(200), args: z.string().max(300_000) }).strict()
const picture = z.object({ type: z.enum(['image/png', 'image/jpeg']), data: z.string().max(12_000_000) }).strict()
const message = z.discriminatedUnion('role', [
  z.object({ role: z.literal('system'), text: z.string().max(200_000) }).strict(),
  z.object({ role: z.literal('user'), text: z.string().max(2_000_000), image: picture.optional() }).strict(),
  z.object({ role: z.literal('assistant'), text: z.string().max(2_000_000), toolCalls: z.array(toolCall).max(50).optional(), /** Its own earlier thinking, for models that want it back. */ thought: z.string().max(400_000).optional() }).strict(),
  z.object({ role: z.literal('tool'), callId: z.string().min(1).max(200), text: z.string().max(2_000_000) }).strict(),
])
const tool = z.object({ name: z.string().regex(/^[\w-]{1,64}$/), description: z.string().max(4000), parameters: z.record(z.string(), z.unknown()) }).strict()
const hasPicture = (m: z.infer<typeof message>): boolean => m.role === 'user' && m.image !== undefined
const askSchema = z
  .object({ messages: z.array(message).min(1).max(2000), tools: z.array(tool).max(128).default([]), maxOutput: z.number().int().min(1).max(100_000), think: z.enum(THINK).default('normal'), /** The job is stuck: the stronger model may answer this one, if the person allowed one. */ strong: z.boolean().optional() })
  .strict()
  .refine((a) => a.messages.filter(hasPicture).length <= 1, 'one picture at a time')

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
  settings: ModelSettings
}

export interface ModelReply {
  text: string
  toolCalls: Array<{ id: string; name: string; args: string }>
  finish: 'stop' | 'length' | 'tool-calls' | 'other'
  /** Ended by us, because it wrote the same again and again. */
  circles?: true
  /** Only from models that want their thinking back. Never shown to anyone. */
  thought?: string
  tokensIn: number
  tokensOut: number
}
/** Talks to one model service. Throws on failure. */
export type ModelCaller = (model: ModelRow, ask: Ask, signal: AbortSignal, how?: CallHow) => Promise<ModelReply>
/** `once`: no second try, for a test of the model itself. `firstMs`: how long to wait for the first sign, when it was silent the last time. */
export interface CallHow { once?: boolean; firstMs?: number }

export type DoorRefusal =
  | `ticket-${string}` | 'bad-request' | 'ticket-does-not-match-job' | 'job-not-active' | 'job-taken-over' | 'switched-off' | 'no-model-chosen' | 'model-not-available'
  | 'not-tested-for-tools' | 'no-model-for-pictures' | 'identity-content' | 'private-content' | 'work-content-not-allowed' | 'too-long' | 'money-limit' | 'still-running'
export type DoorAnswer =
  | { ok: true; reply: ModelReply; modelId: string; /** Set when the chosen model failed and an allowed backup answered. */ movedFrom?: string; nearLimit: boolean }
  /** `model-away`: it may answer later, so the job waits. `model-failed`: trying again would not help. */
  | { ok: false; why: DoorRefusal | 'model-failed' | 'model-away'; message: string }

/** Thrown by a caller that knows what kind of fault it was. Anything else is judged by its looks. */
export class ModelFault extends Error {
  /** `soon`: worth asking again within seconds. Not after a long silence: that was waited for already. */
  constructor(readonly kind: 'away' | 'failed' | 'too-long', message: string, readonly soon = false) {
    super(message)
  }
}

export interface DoorConfig {
  db: CoworkerDb
  keys: TicketKeys
  call: ModelCaller
  /** The waiting line for a model's machine. Outside services have none. */
  queueFor?: (model: ModelRow) => FairQueue | null
  now?: () => number
  timeoutMs?: number
  waitMs?: number
  /** What our own machines say they read at once. The smaller number of theirs and the list's counts. */
  sizes?: ModelSizes
  /** Told when a second run asks a stored step in other words than the first, e.g. after an update of Forge. `fresh` is false when this change of the job is already in the record. */
  onDrift?: (jobId: string, requestKey: string, fresh: boolean) => void
  /** Which version of the coworkers program this is. Kept with each job it begins. */
  version?: string
}

/** For the error log. The step only: the words of a job never go there. */
export class AskChanged extends Error {
  readonly code: string
  constructor(step: string) {
    super(`step ${step} is asked in other words than the first time`)
    this.name = 'AskChanged'
    this.code = step
  }
}

/** Counted from when the machine takes the question. A long answer from a machine of ours needs minutes; a dead line is noticed much earlier. */
const DEFAULT_TIMEOUT_MS = 12 * 60 * 1000
/** How long a question may stand in the waiting line. Leaving it early would only put the job at the end again. */
const MOST_WAIT_MS = 2 * 60 * 60 * 1000
const ACTIVE = ['planning', 'working']
/** A title is made when the person has their answer already. Not after a Stop: then nothing more runs. */
const FOR_TITLE = [...ACTIVE, 'queued', 'waiting', 'done']
/** A model that did not answer, and has a spare, is left alone for this long: else every step waits for it first. */
const REST_MS = 10 * 60_000
/** Each time in a row it is left alone for twice as long, up to this. */
const MOST_REST_MS = 60 * 60_000
/** The first question after a rest finds out only whether it is back. After that many times it gets its full time again: a slow start is not a fault. */
const PROBE = { firstMs: 90_000, times: 3 }
const WARN_AT = { part: BigInt(8), of: BigInt(10) }

const MESSAGES: Partial<Record<string, string>> = {
  'private-content': 'This job holds private content, so only models on our own machines can be used.',
  'identity-content': 'This job holds an identity document. No model may read it.',
  'work-content-not-allowed': 'Your firm has not allowed this outside model for project content.',
  'money-limit': 'The spending limit is reached. A person must raise it or stop the job.',
  'too-long': 'This is more than the model can read at once.',
  'model-away': 'The model is not answering now.',
}
const no = (why: DoorRefusal | 'model-failed' | 'model-away'): DoorAnswer & { ok: false } => ({ ok: false, why, message: MESSAGES[why] ?? 'The model could not be used.' })

/**
 * The signs a model's own language uses for "here a new speaker begins" and the like. Some machines read them as real also
 * when they stand in a web page or a PDF, and then a stranger's text could speak as Forge or as the person. So in all text
 * their first bracket is changed, here at the one way out. What is stored stays as it was.
 */
const TURN_MARKS = /<(?=\s*(?:\||｜)|\s*\/?\s*(?:think(?:ing)?|tool_(?:call|response|calls|result)|tools?|start_of_turn|end_of_turn)\s*>|<\/?SYS>>)|\[(?=\/?INST\])/gi
export const plainMarks = (text: string): string => text.replace(TURN_MARKS, (b) => (b === '<' ? '‹' : '⁅'))
export function withPlainMarks(m: ModelMessage): ModelMessage {
  const text = plainMarks(m.text)
  return m.role === 'assistant' && m.toolCalls ? { ...m, text, toolCalls: m.toolCalls.map((c) => ({ ...c, args: plainMarks(c.args) })) } : { ...m, text }
}

/** One token is at least one byte in every model we offer, so bytes are a safe upper limit for cost. */
/** A picture counts as this many: more than any model we offer uses for one of the size the page sends. */
const PICTURE_TOKENS = 10_000
const wordBytes = (ask: Ask): number => Buffer.byteLength(JSON.stringify([ask.messages.map((m) => (m.role === 'user' && m.image ? { ...m, image: undefined } : m)), ask.tools]), 'utf8')
export function mostTokens(ask: Ask): number {
  return wordBytes(ask) + ask.messages.filter(hasPicture).length * PICTURE_TOKENS
}
/** Closer guess, used only to refuse text that clearly cannot fit. English is about 4 bytes a token, Hindi about 3. */
const likelyTokens = (ask: Ask): number => Math.ceil(mostTokens(ask) / 5)
/** An answer shorter than this is of no use, so then the question counts as too long. */
const LEAST_ANSWER = 256
/** What the model may write: never more than it can, nor more than what is left after the question. */
export function answerRoom(m: Pick<ModelRow, 'maxOutput' | 'contextTokens'>, ask: Ask): number {
  const left = m.contextTokens - Math.max(likelyTokens(ask), Math.min(Math.ceil(mostTokens(ask) / 3.5), m.contextTokens - LEAST_ANSWER))
  return Math.max(Math.min(LEAST_ANSWER, ask.maxOutput, m.maxOutput), Math.min(ask.maxOutput, m.maxOutput, left))
}

function costOf(m: ModelRow, tokensIn: number, tokensOut: number): bigint {
  const raw = BigInt(m.inMicros) * BigInt(tokensIn) + BigInt(m.outMicros) * BigInt(tokensOut)
  return (raw + BigInt(999)) / BigInt(1000)
}

type AskingJob = JobRow & { modelId?: string | null; engineVersion?: string | null; strongModelId?: string | null }
const restKey = (m: ModelRow): string => `${m.organizationId}\n${m.id}`
const FAULTS: readonly string[] = ['model-failed', 'model-away']
const MOST_SPARES = 3

interface Admitted {
  callId: string
  maxOutput: number
  model: ModelRow
  job: JobRow
  nearLimit: boolean
  /** The stronger model, asked once. Its faults never count for the job's own model. */
  strong: boolean
  /** It stands in for the job's own model. That it reads less says nothing about the own one. */
  spare: boolean
}

const tooLongFor = (a: Admitted): string => (a.strong ? 'stronger-too-long' : a.spare ? 'spare-too-long' : 'too-long')

export class ModelDoor {
  private readonly now: () => number
  /** Models that did not answer: how often in a row, and until when they rest. Only in this process: after a restart it is simply tried again. */
  private readonly resting = new Map<string, { times: number; until: number }>()
  private rests = (m: ModelRow, now: number): boolean => (this.resting.get(restKey(m))?.until ?? 0) > now
  private letRest(m: ModelRow): void {
    const now = this.now()
    // Off by its hours: it is looked at again when it opens, and nothing is held against it.
    const opens = m.settings.hours && opensAt(m.settings.hours, new Date(now))
    const times = (this.resting.get(restKey(m))?.times ?? 0) + 1
    this.resting.set(restKey(m), opens ? { times: 0, until: opens.getTime() } : { times, until: now + Math.min(MOST_REST_MS, REST_MS * 2 ** (times - 1)) })
  }

  /** Its rest ends early, because nobody else can do it. How often it was silent is remembered. */
  private awake(m: ModelRow): void { const r = this.resting.get(restKey(m)); if (r) this.resting.set(restKey(m), { ...r, until: 0 }) }

  constructor(private readonly cfg: DoorConfig) {
    this.now = cfg.now ?? Date.now
  }

  /** `outer` ends the call early: the person pressed Stop, or another runner has the job. */
  async ask(ticket: string, requestKey: string, input: unknown, kind: QueueClass = 'coworker', outer?: AbortSignal): Promise<DoorAnswer> {
    const t = verifyTicket(ticket, 'model-door', this.cfg.keys, this.now())
    if (!t.ok) return no(`ticket-${t.reason}`)
    const parsed = askSchema.safeParse(input)
    if (!parsed.success || !/^[\w.:-]{1,200}$/.test(String(requestKey))) return no('bad-request')

    if (parsed.data.strong) {
      const helped = await this.askStrong(t.claims, requestKey, parsed.data, kind, outer)
      if (helped) return helped
    }
    let first = await this.admit(t.claims, requestKey, parsed.data, null)
    if ('rests' in first) {
      const moved = await this.spares(t.claims, requestKey, parsed.data, first.rests, no('model-away'), kind, outer)
      if (moved.ok || !FAULTS.includes(moved.why)) return moved
      // No spare may do it, or none answers: then its own model is asked after all.
      this.awake(first.rests)
      first = await this.admit(t.claims, requestKey, parsed.data, null)
    }
    if ('rests' in first) return no('model-away')
    if (!('callId' in first)) return first
    const answer = await this.run(first, parsed.data, kind, outer)
    if (answer.ok || !FAULTS.includes(answer.why)) return answer
    const moved = await this.spares(t.claims, requestKey, parsed.data, first.model, answer, kind, outer)
    // Only for silence. "I cannot do this request" is about one job, and must not send everyone to the spare.
    if (moved.ok && answer.why === 'model-away') this.letRest(first.model)
    return moved
  }

  /** M08: only spares the list names, one after the other, each checked from the start like any other model. `answer`: what the first one said. */
  private async spares(c: TicketClaims, requestKey: string, ask: Ask, first: ModelRow, answer: DoorAnswer & { ok: false }, kind: QueueClass, outer?: AbortSignal): Promise<DoorAnswer> {
    const tried = [first]
    let away = answer.why === 'model-away'
    while (tried.length <= MOST_SPARES) {
      const last = tried.at(-1)!
      if (!last.backupId || tried.some((m) => m.id === last.backupId)) break
      const spare = await this.admit(c, requestKey, ask, last)
      if (!('callId' in spare)) break
      const moved = await this.run(spare, ask, kind, outer)
      if (moved.ok) return { ...moved, movedFrom: first.id }
      if (!FAULTS.includes(moved.why)) return moved.why === 'job-not-active' || moved.why === 'job-taken-over' ? moved : answer
      away ||= moved.why === 'model-away'
      tried.push(spare.model)
    }
    // One of them may be back in a minute: then the job waits instead of failing.
    return away ? no('model-away') : answer
  }

  /** Null when there is no stronger model for this, or it did not answer: then the job's own model does it, as always. */
  private async askStrong(c: TicketClaims, requestKey: string, ask: Ask, kind: QueueClass, outer?: AbortSignal): Promise<DoorAnswer | null> {
    const a = await this.admit(c, requestKey, ask, null, true)
    if ('rests' in a) return null
    if (!('callId' in a)) return a.ok ? a : null
    const said = await this.run(a, ask, kind, outer)
    if (!said.ok && said.why === 'model-away') this.letRest(a.model)
    return said.ok || said.why === 'job-not-active' ? said : null
  }

  private async admit(c: TicketClaims, requestKey: string, ask: Ask, failed: ModelRow | null, strong = false): Promise<Admitted | DoorAnswer | { rests: ModelRow }> {
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const job = (await lockJob(q, c.orgId, c.jobId)) as AskingJob | null
      if (!job || job.userId !== c.userId || job.projectId !== c.projectId || job.coworkerId !== c.coworkerId) return no('ticket-does-not-match-job')
      if (!(requestKey === TITLE_KEY ? FOR_TITLE : ACTIVE).includes(job.status) || now >= job.deadlineAt) return no('job-not-active')
      if (c.run !== undefined && job.runs !== c.run) return no('job-taken-over')
      const requestHash = sha256Hex(canonicalJson({ v: 1, ask: JSON.parse(JSON.stringify(ask)) }))
      // A step keeps its first answer, whichever model gave it: the person may have changed the model since.
      const [seen] = await q<{ requestHash: string; status: string; answer: ModelReply | null; modelId: string; reason: string | null }>(
        `SELECT "requestHash","status","answer","modelId","reason" FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3
         ORDER BY ("status" = 'done') DESC, ("status" = 'running') DESC, ("reason" = 'too-long') DESC NULLS LAST LIMIT 1`,
        c.orgId, job.id, requestKey,
      )
      // Forge may have been updated while the job waited, so rules or tool texts read a little differently now. The step was
      // still answered: the job goes on from that answer instead of breaking.
      if (seen && seen.requestHash !== requestHash) this.cfg.onDrift?.(job.id, requestKey, await this.noteChange(q, c, job, requestKey, requestHash, now))
      // "Too long" is kept like an answer: the engine shortened the talk because of it, and must do the same again.
      if (seen?.status === 'failed' && seen.reason === 'too-long') return no('too-long')
      if (seen?.status === 'done' && seen.answer) return { ok: true, reply: seen.answer, modelId: seen.modelId, nearLimit: false }
      if (seen?.status === 'running') return no('still-running')

      const sees = ask.messages.some(hasPicture)
      const wanted = strong ? job.strongModelId : failed ? failed.backupId : sees ? await seeingModel(q, c.orgId, job.modelId ?? '') : job.modelId
      if (!wanted) return no(sees ? 'no-model-for-pictures' : 'no-model-chosen')
      const listed = await findModel(q, c.orgId, wanted)
      const model = listed && this.cfg.sizes ? { ...listed, contextTokens: this.cfg.sizes.room(listed) } : listed
      if (!model) return no('model-not-available')
      if (await isOff(q, job, model.id)) return no('switched-off')
      if (!failed && this.rests(model, now.getTime())) return { rests: model }

      const why = refusalFor(job, model, ask, failed)
      if (why) {
        await appendRecord(q, { orgId: c.orgId, event: 'model-refused', jobId: job.id, actorId: c.coworkerId, summary: `${model.id}: ${why}` }, now)
        if (why === 'too-long' && !strong) await q(
          `INSERT INTO "CoworkerModelCall" ("id","organizationId","jobId","userId","requestKey","requestHash","modelId","status","reason","reservedMicros","costMicros","createdAt","finishedAt")
           VALUES ($1,$2,$3,$4,$5,$6,$7,'failed',$9,0,0,$8::timestamptz,$8::timestamptz)
           ON CONFLICT ("organizationId","jobId","requestKey","modelId") DO UPDATE SET "reason" = $9 WHERE "CoworkerModelCall"."status" = 'failed'`,
          randomUUID(), c.orgId, job.id, job.userId, requestKey, requestHash, model.id, now.toISOString(), failed ? 'spare-too-long' : 'too-long',
        )
        return no(why)
      }
      const maxOutput = answerRoom(model, { ...ask, maxOutput: ask.maxOutput + thinkingRoom(model.settings, ask.think) })
      const reserve = costOf(model, mostTokens(ask), maxOutput)
      const money = await checkMoney(q, job, reserve, now)
      if (!money.ok) {
        await appendRecord(q, { orgId: c.orgId, event: 'model-refused', jobId: job.id, actorId: c.coworkerId, summary: `${model.id}: money-limit (${money.scope})` }, now)
        return no('money-limit')
      }
      if (this.cfg.version && !job.engineVersion) await q(`UPDATE "CoworkerJob" SET "engineVersion" = $3 WHERE "organizationId" = $1 AND "id" = $2 AND NOT EXISTS (SELECT 1 FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "jobId" = $2)`, c.orgId, job.id, this.cfg.version)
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
      await appendRecord(q, { orgId: c.orgId, event: 'model-asked', jobId: job.id, actionId: callId, actorId: c.coworkerId, summary: `${model.id} (${LABELS[job.label]})${failed ? `, backup for ${failed.id}` : strong ? ', the stronger one' : ''}`, contentHash: requestHash }, now)
      return { callId, maxOutput, model, job, nearLimit: money.near, strong, spare: failed !== null }
    })
  }

  /**
   * One line in the record for each change of a job: every later step holds the changed one too, so they all differ.
   * Returns false when the line is already there.
   */
  private async noteChange(q: Query, c: TicketClaims, job: AskingJob, step: string, hash: string, now: Date): Promise<boolean> {
    const to = this.cfg.version ?? 'unknown'
    const [known] = await q(`SELECT 1 AS x FROM "CoworkerRecord" WHERE "organizationId" = $1 AND "jobId" = $2 AND "event" = 'ask-changed' AND ("contentHash" = $3 OR "summary" LIKE '%to ' || $4) LIMIT 1`, c.orgId, job.id, hash, to)
    if (known) return false
    await appendRecord(q, { orgId: c.orgId, event: 'ask-changed', jobId: job.id, actorId: c.coworkerId, summary: `${step}: asked in other words than the first time, program ${job.engineVersion ?? 'unknown'} to ${to}`, contentHash: hash }, now)
    return true
  }

  private async run(a: Admitted, ask: Ask, kind: QueueClass, outer?: AbortSignal): Promise<DoorAnswer> {
    const within = (ms: number): AbortSignal => (outer ? AbortSignal.any([AbortSignal.timeout(ms), outer]) : AbortSignal.timeout(ms))
    const queue = this.cfg.queueFor?.(a.model) ?? null
    let sent = false
    const before = this.resting.get(restKey(a.model))
    const how: CallHow | undefined = before && before.times > 0 && before.times <= PROBE.times ? { firstMs: PROBE.firstMs } : undefined
    const work = (): Promise<ModelReply> => {
      sent = true
      const signal = within(this.cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      return Promise.race([this.cfg.call(a.model, { ...ask, messages: ask.messages.map(withPlainMarks), maxOutput: a.maxOutput }, signal, how), aborted(signal)])
    }
    let reply: ModelReply
    try {
      reply = queue ? await queue.run({ kind, orgId: a.job.organizationId, userId: a.job.userId }, within(this.cfg.waitMs ?? MOST_WAIT_MS), work) : await work()
    } catch (e) {
      if (outer?.aborted) {
        await this.settle(a, 'failed', sent ? null : BigInt(0), null, 'stopped')
        return no('job-not-active')
      }
      const kindOf = faultOf(e)
      // Never sent, or turned away for its length: free. Sent and failed: we cannot know, so the full amount stays counted.
      await this.settle(a, 'failed', sent && kindOf !== 'too-long' ? null : BigInt(0), null, kindOf === 'too-long' ? tooLongFor(a) : e instanceof Error ? e.name : 'error')
      return no(kindOf === 'too-long' ? 'too-long' : kindOf === 'away' ? 'model-away' : 'model-failed')
    }
    this.resting.delete(restKey(a.model))
    // Asked after the answer too: some machines only know once the model is loaded.
    const reads = (await this.cfg.sizes?.learn(a.model)) ?? null
    if (reads !== null && cutShort(wordBytes(ask), reply, reads, LEAST_ANSWER)) {
      await this.settle(a, 'failed', costOf(a.model, reply.tokensIn, reply.tokensOut), null, tooLongFor(a))
      return no('too-long')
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

  /** How much the model really reads. Asks its machine when that is not known yet. */
  async reads(orgId: string, modelId: string): Promise<number | null> {
    const m = this.cfg.sizes ? await this.cfg.db.tx((q) => findModel(q, orgId, modelId)) : null
    return m && this.cfg.sizes!.learn(m)
  }

  /** Is its machine off at this time of day? Then the name of the model, its hours, and when it comes on. */
  async off(orgId: string, modelId: string): Promise<{ name: string; hours: Hours; opens: Date } | null> {
    const m = await this.cfg.db.tx((q) => findModel(q, orgId, modelId))
    const opens = m?.settings.hours ? opensAt(m.settings.hours, new Date(this.now())) : null
    return m && opens ? { name: m.name, hours: m.settings.hours!, opens } : null
  }

  /** Called when a runner takes up a job: its last run is over, so a call it left open is over too. The full amount stays counted. */
  async closeInterrupted(orgId: string, jobId: string): Promise<number> {
    const rows = await this.cfg.db.tx((q) =>
      q(`UPDATE "CoworkerModelCall" SET "status" = 'failed', "reason" = 'interrupted', "finishedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'running' RETURNING "id"`, orgId, jobId, new Date(this.now()).toISOString()),
    )
    return rows.length
  }

  /** Closes calls left "running" by a crash. Their full reserved amount stays counted. */
  async sweep(orgId: string): Promise<number> {
    const cutoff = new Date(this.now() - (this.cfg.waitMs ?? MOST_WAIT_MS) - 2 * (this.cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS)).toISOString()
    const rows = await this.cfg.db.tx((q) =>
      q(`UPDATE "CoworkerModelCall" SET "status" = 'failed', "reason" = 'interrupted' WHERE "organizationId" = $1 AND "status" = 'running' AND "createdAt" < $2::timestamptz RETURNING "id"`, orgId, cutoff),
    )
    return rows.length
  }
}

/** Out of time, no connection, busy or down: worth waiting for. Everything else would only fail again. */
function faultOf(e: unknown): 'away' | 'failed' | 'too-long' {
  if (e instanceof ModelFault) return e.kind
  if (e instanceof QueueFullError) return 'away'
  const name = e instanceof Error ? e.name : ''
  return name === 'TimeoutError' || name === 'AbortError' ? 'away' : 'failed'
}

function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true }))
}

function refusalFor(job: JobRow, m: ModelRow, ask: Ask, failed: ModelRow | null): DoorRefusal | null {
  // A backup outside our machines never stands in for a private model, whatever the content (M08).
  if (failed?.isPrivate && !m.isPrivate) return 'private-content'
  const read = modelMayRead(LABELS[job.label] ?? 'identity', m)
  if (!read.ok) return read.reason
  // Pictures of a screen can show anything, so they never go outside, whatever the job holds.
  if (ask.messages.some(hasPicture) && !m.isPrivate) return 'private-content'
  if (ask.messages.some(hasPicture) && !m.marks.includes('pictures')) return 'no-model-for-pictures'
  if (ask.tools.length > 0 && !m.marks.includes('tools')) return 'not-tested-for-tools'
  if (likelyTokens(ask) + Math.min(ask.maxOutput, LEAST_ANSWER) > m.contextTokens) return 'too-long'
  return null
}

/** The firm's own entry wins over RIG's shared one. */
async function findModel(q: Query, orgId: string, id: string): Promise<ModelRow | null> {
  const rows = await q<ModelRow & { enabled: boolean }>(
    `SELECT * FROM "CoworkerModel" WHERE "id" = $2 AND "organizationId" IN ($1, '*') ORDER BY ("organizationId" = $1) DESC LIMIT 1`, orgId, id,
  )
  if (!rows[0]?.enabled) return null
  // A model with settings nobody can read is not used: wrong ones make a good model answer badly, without a word.
  const settings = modelSettings.safeParse(rows[0].settings)
  return settings.success ? { ...rows[0], settings: settings.data } : null
}

/** The job's own model if it can see, else another one on our own machines that can. */
async function seeingModel(q: Query, orgId: string, own: string): Promise<string | null> {
  const [m] = await q<{ id: string }>(
    `SELECT "id" FROM (SELECT DISTINCT ON ("id") * FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') ORDER BY "id", ("organizationId" = $1) DESC) m
     WHERE "enabled" AND "isPrivate" AND 'pictures' = ANY("marks") ORDER BY ("id" = $2) DESC, "id" LIMIT 1`, orgId, own)
  return m?.id ?? null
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
