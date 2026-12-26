/**
 * The model door: the only way the engine reaches any AI model. It trusts the job ticket and Forge's own rows,
 * never the engine: the person's chosen model, the job's content label and the money left all come from the
 * database. The most a call could cost is set aside before it runs, so parallel calls cannot overspend.
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

import { canonicalJson, sha256Hex } from './canonical'
import { quick, type CoworkerDb, type Query } from './db'
import { fillOf } from './fill'
import { lockJob, type JobRow } from './gate'
import { JOB_FAMILY } from './job-family'
import { LABELS } from './labels'
import { opensAt, type Hours } from './model-hours'
import { findModel, type ListedModel, type ModelRow } from './model-list'
import { movedAt, takeWish } from './model-moves'
import { needsOf, WHY_NOT, whyNotModel, type ModelNo } from './model-rule'
import { THINK, thinkingRoom } from './model-settings'
import { cutShort, type ModelSizes } from './model-size'
import { checkMoney, type Purse, type Scope } from './money'
import { QueueFullError, type FairQueue, type QueueClass } from './queue'
import { appendRecord } from './record'
import { sideModel } from './side-models'
import { verifyTicket, type TicketClaims, type TicketKeys } from './ticket'
import { TITLE_KEY } from './title'
import { workTime } from './work-time'

const toolCall = z.object({ id: z.string().min(1).max(200), name: z.string().min(1).max(200), args: z.string().max(300_000) }).strict()
const picture = z.object({ type: z.enum(['image/png', 'image/jpeg']), data: z.string().max(12_000_000) }).strict()
const message = z.discriminatedUnion('role', [
  z.object({ role: z.literal('system'), text: z.string().max(200_000) }).strict(),
  z.object({ role: z.literal('user'), text: z.string().max(2_000_000), image: picture.optional() }).strict(),
  z.object({ role: z.literal('assistant'), text: z.string().max(2_000_000), toolCalls: z.array(toolCall).max(50).optional(), /** Its own earlier thinking, for models that want it back. */ thought: z.string().max(400_000).optional() }).strict(),
  z.object({ role: z.literal('tool'), callId: z.string().min(1).max(200), text: z.string().max(2_000_000) }).strict(),
])
const tool = z.object({ name: z.string().regex(/^[\w-]{1,64}$/), description: z.string().max(20_000), parameters: z.record(z.string(), z.unknown()) }).strict()
const hasPicture = (m: z.infer<typeof message>): boolean => m.role === 'user' && m.image !== undefined
const askSchema = z
  .object({ messages: z.array(message).min(1).max(2000), tools: z.array(tool).max(128).default([]), maxOutput: z.number().int().min(1).max(100_000), think: z.enum(THINK).default('normal'), /** The job is stuck: the stronger model may answer this one, if the person allowed one. */ strong: z.boolean().optional(), /** The talk is made shorter for a model that reads less: the one before may still do that, if it is allowed. */ before: z.boolean().optional(), /** Help at the side, by the model the admin chose for it (see side-models.ts). */ side: z.enum(['meaning', 'tricks']).optional() })
  .strict()
  .refine((a) => a.messages.filter(hasPicture).length <= 1, 'one picture at a time')

export type ModelAsk = z.input<typeof askSchema>
/** Would the door take this question at all? */
export const fitsDoor = (ask: unknown): boolean => askSchema.safeParse(ask).success
type Ask = z.output<typeof askSchema>
export type ModelMessage = z.infer<typeof message>

export type { ModelRow } from './model-list'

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
  | `ticket-${string}` | 'bad-request' | 'ticket-does-not-match-job' | 'job-not-active' | 'job-taken-over' | 'no-model-chosen'
  | ModelNo | 'too-long' | 'money-limit' | 'run-limit' | 'still-running' | 'model-changed' | 'side-off' | 'no-side-model'
export type DoorAnswer =
  | { ok: true; reply: ModelReply; modelId: string; /** Set when the chosen model failed and an allowed backup answered. */ movedFrom?: string; nearLimit: boolean; /** Limits of which most is used now. */ near?: Purse[] }
  /** `model-away`: it may answer later, so the job waits. `model-failed`: trying again would not help. */
  | {
    ok: false; why: DoorRefusal | 'model-failed' | 'model-away'; message: string
    /** With `model-changed`: from here on another model works, and its talk may take this much. Ask again under another key. */
    room?: number
    /** With `money-limit`: whose. */
    scope?: Scope | 'none'
    /** With `run-limit`: which one of the limits the person set for each run of a repeating job. */
    limit?: 'money' | 'time'
    /** With `switched-off`: everything is, so another model would not help. */
    all?: true
  }
/** Has this run, with its helpers, worked as long as its person allows? */
async function outOfTime(q: Query, orgId: string, jobId: string, now: Date): Promise<boolean> {
  const [r] = await q<{ id: string; most: number | null }>(`${JOB_FAMILY} SELECT j."id", j."mostMinutes" AS "most" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" IN (SELECT "id" FROM root)`, orgId, jobId)
  return r?.most != null && (await workTime(q, orgId, [r.id], now)).get(r.id)! >= r.most * 60_000
}

/** `changes`: this question may be the first one for a model the person changed to. Only the engine knows what to do then. */
export interface AskMore { changes?: boolean }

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
  /** Told when a question of Forge's own making does not fit, and where. No model was asked. */
  onUnfit?: (jobId: string, where: string) => void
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
const BESIDE = [...ACTIVE, 'queued', 'waiting', 'paused']
/** A title is made when the person has their answer already. Not after a Stop: then nothing more runs. */
const FOR_TITLE = [...ACTIVE, 'queued', 'waiting', 'done']
/** A model that did not answer, and has a spare, is left alone for this long: else every step waits for it first. */
const REST_MS = 10 * 60_000
/** Each time in a row it is left alone for twice as long, up to this. */
const MOST_REST_MS = 60 * 60_000
/** The first question after a rest finds out only whether it is back. After that many times it gets its full time again: a slow start is not a fault. */
const PROBE = { firstMs: 90_000, times: 3 }

export const NO_LIMIT = 'Your firm has not set a spending limit yet, so no outside model is asked. An admin can set it.'
const MESSAGES: Partial<Record<string, string>> = {
  'side-off': 'An admin has switched this off.',
  'no-side-model': 'No model on our own machines can do this now.',
  'private-content': 'This job holds private content, so only models on our own machines can be used.',
  'identity-content': 'This job holds an identity document. No model may read it.',
  'work-content-not-allowed': 'Your firm has not allowed this outside model for project content.',
  'money-limit': 'The spending limit is reached. A person must raise it or stop the job.',
  'run-limit': 'This run has used what the person allows for one run.',
  'too-long': 'This is more than the model can read at once.',
  'model-away': 'The model is not answering now.',
}
const no = (why: DoorRefusal | 'model-failed' | 'model-away'): DoorAnswer & { ok: false } => ({ ok: false, why, message: MESSAGES[why] ?? (WHY_NOT as Partial<Record<string, string>>)[why] ?? 'The model could not be used.' })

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

type AskingJob = JobRow & { modelId?: string | null; engineVersion?: string | null; strongModelId?: string | null; modelBefore?: string | null }
const restKey = (m: ModelRow): string => `${m.organizationId}\n${m.id}`
const FAULTS: readonly string[] = ['model-failed', 'model-away']
const MOST_SPARES = 3
/** The coworker that checks a model or a tool for an admin (see tools-check.ts). Nobody can start a job with it. */
const CHECK_JOB = 'forge-check'

interface Admitted {
  callId: string
  maxOutput: number
  model: ModelRow
  job: JobRow
  near: Purse[]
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
  async ask(ticket: string, requestKey: string, input: unknown, kind: QueueClass = 'coworker', outer?: AbortSignal, more: AskMore = {}): Promise<DoorAnswer> {
    const t = verifyTicket(ticket, 'model-door', this.cfg.keys, this.now())
    if (!t.ok) return no(`ticket-${t.reason}`)
    const parsed = askSchema.safeParse(input)
    if (!parsed.success || !/^[\w.:-]{1,200}$/.test(String(requestKey))) {
      // A fault of Forge itself, so it is said aloud: where it does not fit, never what stood there.
      this.cfg.onUnfit?.(t.claims.jobId, parsed.success ? 'request key' : parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.code}`).join(', '))
      return no('bad-request')
    }

    if (more.changes) {
      let moved = await this.moved(t.claims, requestKey, parsed.data)
      if (moved && 'learn' in moved) { await this.cfg.sizes!.learn(moved.learn); moved = await this.moved(t.claims, requestKey, parsed.data) }
      if (moved && 'room' in moved) return { ...no('model-changed'), room: moved.room }
    }
    for (const other of ['strong', 'before'] as const) {
      const helped = parsed.data[other] ? await this.askOther(t.claims, requestKey, parsed.data, kind, other, outer) : null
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

  /** M09: is this the question at which the model changes? A question that has its answer keeps it. */
  private async moved(c: TicketClaims, requestKey: string, ask: Ask): Promise<{ learn: ListedModel } | { room: number } | null> {
    // Hardly ever does anybody change it. One asked for in this very moment counts from the next question.
    if ((await quick(this.cfg.db)(`SELECT 1 AS x FROM "CoworkerModelChange" WHERE "organizationId" = $1 AND "jobId" = $2 LIMIT 1`, c.orgId, c.jobId)).length === 0) return null
    return this.cfg.db.tx(async (q) => {
      const job = await lockJob(q, c.orgId, c.jobId)
      if (!job || job.userId !== c.userId || !ACTIVE.includes(job.status) || (c.run !== undefined && job.runs !== c.run)) return null
      const room = await movedAt(q, job, requestKey)
      if (room !== null) return { room }
      const had = await q(`SELECT 1 AS x FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3 AND ("status" IN ('done','running') OR "reason" = 'too-long') LIMIT 1`, c.orgId, job.id, requestKey)
      return had.length > 0 ? null : takeWish(q, job, requestKey, ask.tools.map((t) => t.name), this.cfg.sizes, new Date(this.now()))
    })
  }

  /** Null when there is no such other model, or it may not or did not answer: then the job's own model does it, as always. */
  private async askOther(c: TicketClaims, requestKey: string, ask: Ask, kind: QueueClass, other: 'strong' | 'before', outer?: AbortSignal): Promise<DoorAnswer | null> {
    const a = await this.admit(c, requestKey, ask, null, other)
    if ('rests' in a) return null
    if (!('callId' in a)) return a.ok ? a : null
    const said = await this.run(a, ask, kind, outer)
    if (!said.ok && said.why === 'model-away') this.letRest(a.model)
    return said.ok || said.why === 'job-not-active' ? said : null
  }

  private async admit(c: TicketClaims, requestKey: string, ask: Ask, failed: ModelRow | null, other: 'strong' | 'before' | null = null): Promise<Admitted | DoorAnswer | { rests: ModelRow }> {
    const strong = other !== null
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const job = (await lockJob(q, c.orgId, c.jobId)) as AskingJob | null
      if (!job || job.userId !== c.userId || job.projectId !== c.projectId || job.coworkerId !== c.coworkerId) return no('ticket-does-not-match-job')
      // A side question of the person may be answered while the job itself waits. Only for a question that is really stored.
      const beside = (requestKey.startsWith('aside:') && (await q(`SELECT 1 AS x FROM "CoworkerAside" WHERE "organizationId" = $1 AND "jobId" = $2 AND "id" = $3 AND "status" = 'waiting'`, c.orgId, job.id, requestKey.slice(6))).length === 1) ||
        // An approved step runs while its job still waits. What it brings has its lines looked at all the same, and it may look at what a press did, as long as that step is under way.
        (/^(?:planted|look):/.test(requestKey) && (await q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "id" = $3 AND "status" = 'running'`, c.orgId, job.id, requestKey.split(':')[1] ?? '')).length === 1)
      if (!(beside ? BESIDE : requestKey === TITLE_KEY ? FOR_TITLE : ACTIVE).includes(job.status) || now >= job.deadlineAt) return no('job-not-active')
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
      const help = other || failed ? undefined : sees ? 'pictures' as const : ask.side
      const side = help && await sideModel(q, c, help, { label: LABELS[job.label] ?? 'identity', own: job.modelId ?? null, now })
      if (side && 'no' in side) return no(LABELS[job.label] === 'identity' ? 'identity-content' : side.no === 'no-side-model' && sees ? 'no-model-for-pictures' : side.no)
      const wanted = other === 'before' ? job.modelBefore : strong ? job.strongModelId : failed ? failed.backupId : side ? side.modelId : job.modelId
      if (!wanted) return no('no-model-chosen')
      const row = await findModel(q, c, wanted)
      // Chosen by the admin for everybody's side work, whoever it is given to otherwise.
      const found = row && side ? { ...row, forYou: true } : row
      // Before a firm's new model is on, only its own check may ask it, and never for the content of a job.
      const listed = found?.addedBy && job.coworkerId === CHECK_JOB && job.label === 0 ? { ...found, enabled: true, forYou: true, marks: ['chat', 'tools'] } : found
      if (!listed?.enabled) return no('model-not-available')
      const model = this.cfg.sizes ? { ...listed, contextTokens: this.cfg.sizes.room(listed) } : listed
      const off = await isOff(q, job, model.id)
      if (off) return { ...no('switched-off'), ...(off === 'all' ? { all: true as const } : {}) }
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
      if (requestKey !== TITLE_KEY && (await outOfTime(q, c.orgId, job.id, now))) return { ...no('run-limit'), limit: 'time' }
      const money = await checkMoney(q, job, reserve, now)
      if (!money.ok && money.purse?.own) return { ...no('run-limit'), limit: 'money' }
      if (!money.ok) {
        await appendRecord(q, { orgId: c.orgId, event: 'model-refused', jobId: job.id, actorId: c.coworkerId, summary: `${model.id}: money-limit (${money.scope})` }, now)
        return { ...no('money-limit'), scope: money.scope, ...(money.scope === 'none' ? { message: NO_LIMIT } : {}) }
      }
      if (this.cfg.version && !job.engineVersion) await q(`UPDATE "CoworkerJob" SET "engineVersion" = $3 WHERE "organizationId" = $1 AND "id" = $2 AND NOT EXISTS (SELECT 1 FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "jobId" = $2)`, c.orgId, job.id, this.cfg.version)
      const callId = randomUUID()
      // A failed try of the same step is replaced, but what it may have cost stays counted.
      await q(
        `UPDATE "CoworkerModelCall" SET "requestKey" = "requestKey" || '#' || "id" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3 AND "modelId" = $4 AND "status" = 'failed'`,
        c.orgId, job.id, requestKey, model.id,
      )
      await q(
        `INSERT INTO "CoworkerModelCall" ("id","organizationId","jobId","userId","requestKey","requestHash","modelId","status","reservedMicros","createdAt","fill")
         VALUES ($1,$2,$3,$4,$5,$6,$7,'running',$8::bigint,$9::timestamptz,$10::jsonb)`,
        callId, c.orgId, job.id, job.userId, requestKey, requestHash, model.id, reserve, now.toISOString(), JSON.stringify(fillOf(ask)),
      )
      await appendRecord(q, { orgId: c.orgId, event: 'model-asked', jobId: job.id, actionId: callId, actorId: c.coworkerId, summary: `${model.id} (${LABELS[job.label]})${failed ? `, backup for ${failed.id}` : other === 'strong' ? ', the stronger one' : other === 'before' ? ', the one before' : ''}`, contentHash: requestHash }, now)
      return { callId, maxOutput, model, job, near: money.near, strong, spare: failed !== null }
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
    return { ok: true, reply, modelId: a.model.id, nearLimit: a.near.length > 0, ...(a.near.length > 0 ? { near: a.near } : {}) }
  }

  private async settle(a: Admitted, status: 'done' | 'failed', cost: bigint | null, reply: ModelReply | null, reason: string | null): Promise<void> {
    await quick(this.cfg.db)(
        `UPDATE "CoworkerModelCall" SET "status" = $3, "costMicros" = $4::bigint, "tokensIn" = $5::int, "tokensOut" = $6::int, "answer" = $7::jsonb, "reason" = $8, "finishedAt" = $9::timestamptz
         WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'running'`,
        a.job.organizationId, a.callId, status, cost, reply?.tokensIn ?? null, reply?.tokensOut ?? null, reply ? JSON.stringify(reply) : null, reason, new Date(this.now()).toISOString(),
    )
  }

  /** How much the model really reads. Asks its machine when that is not known yet. */
  async reads(orgId: string, modelId: string): Promise<number | null> {
    const m = this.cfg.sizes ? await this.cfg.db.tx((q) => findModel(q, { orgId, userId: '' }, modelId)) : null
    return m?.enabled ? this.cfg.sizes!.learn(m) : null
  }

  /** Is its machine off at this time of day? Then the name of the model, its hours, and when it comes on. */
  async off(orgId: string, modelId: string): Promise<{ name: string; hours: Hours; opens: Date } | null> {
    const m = await this.cfg.db.tx((q) => findModel(q, { orgId, userId: '' }, modelId))
    const opens = m?.enabled && m.settings.hours ? opensAt(m.settings.hours, new Date(this.now())) : null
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

function refusalFor(job: JobRow, m: ListedModel, ask: Ask, failed: ModelRow | null): DoorRefusal | null {
  // A backup outside our machines never stands in for a private model, whatever the content (M08).
  if (failed?.isPrivate && !m.isPrivate) return 'private-content'
  const why = whyNotModel(m, { label: LABELS[job.label] ?? 'identity', needs: needsOf(ask.tools.map((t) => t.name)), picture: ask.messages.some(hasPicture) })
  if (why) return why
  return likelyTokens(ask) + Math.min(ask.maxOutput, LEAST_ANSWER) > m.contextTokens ? 'too-long' : null
}

async function isOff(q: Query, job: JobRow, modelId: string): Promise<'all' | 'model' | null> {
  const rows = await q<{ target: string }>(
    `SELECT "target" FROM "CoworkerSwitch" WHERE "organizationId" IN ($1, '*')
       AND ("scope" = 'all' OR ("scope" = 'coworker' AND "target" = $2) OR ("scope" = 'tool' AND "target" = $3) OR ("scope" = 'person' AND "target" = $4)) ORDER BY "target" = $3 LIMIT 1`,
    job.organizationId, job.coworkerId, `model:${modelId}`, job.userId,
  )
  return !rows[0] ? null : rows[0].target === `model:${modelId}` ? 'model' : 'all'
}
