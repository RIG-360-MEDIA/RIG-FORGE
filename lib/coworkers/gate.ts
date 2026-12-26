/**
 * The gate: the only way any action happens. Every request is checked against the job ticket, stored and
 * recorded BEFORE it runs, then allowed, asked or refused. If the database is down, nothing runs.
 */
import { randomUUID } from 'node:crypto'

import { closeAside } from './card-aside'
import { leftOpen, mayHaveOpen } from './left-open'
import { ownWords } from './own-words'
import { actionHash, canonicalJson, sha256Hex } from './canonical'
import type { Cover } from './coverage'
import { quick, together, type CoworkerDb, type Query } from './db'
import { asksFirst } from './asks-first'
import { JOB_FAMILY, lockAbove } from './job-family'
import { isClosed, switchedOff } from './rights'
import { standsStill } from './browser-memory'
import { helpedAlready } from './helped'
import { goesToTheirs, ownFirst } from './own-first'
import { restingSite } from './site-rest'
import { askedHash, formMark, sameHash, whomHashes } from './same'
import { guarded, proofLine, NOT_UNDONE, seniorOfUndo, tellPerson, tellUndone, wayBackOf } from './undo'
import { LABELS, labelRank, parseLabel, type Label } from './labels'
import { ASKS, heldBack, isTrying, type JobMode } from './job-mode'
import { decide, type PolicyDecision } from './policy'
import { LOST_MS } from './computers'
import { LOOK_AFTER_MS, newsText } from './look-back'
import type { DoorAnswer, ModelAsk } from './model-door'
import { cleanResult } from './planted'
import { clearedBefore } from './planted-before'
import { cleanWithModel, type AskAside } from './planted-check'
import { appendRecord, cutText } from './record'
import { houseWords, lookAgain, lookAsk, nowhereIn, personDecides, readLook, wantedOf, type Fit, type Looked, type SecondLook } from './second-look'
import { REFUSALS, type RefusalId } from './refusals'
import { verifyTicket, type TicketClaims, type TicketKeys, type TicketSubject } from './ticket'
import { nothingPrivate } from './search-private'
import { asTypedWords } from './typed-words'
import { DEFAULT_ROOM, isRecord, readable, shownFor } from './words'
import { NotDoneError, StillGoing, ToolSaid, type ActionDef, type CardNote, type LookedBack, type Noted, type Risk, type ToolContext, type ToolOutcome, type ToolRegistry, type OutgoingValue } from './tools'
import { noteWouldHave } from './would-have'

export interface GateConfig {
  /** Told when a tool gave something else than it says it gives. The work goes on. */
  oddResult?: (tool: string, trouble: string) => void
  /** Told when a tool broke in a way nobody foresaw. The coworker only hears that it did not work. */
  brokeOff?: (tool: string, error: unknown) => void
  db: CoworkerDb
  tools: ToolRegistry
  keys: TicketKeys
  now?: () => number
  /** How long a waiting question stays open (B09). */
  approvalTtlMs?: number
  toolTimeoutMs?: number
  /** When to look again at an action whose answer got lost (see look-back.ts). */
  lookAfterMs?: readonly number[]
  /** Is this person still in the firm, with coworkers turned on? Asked before every step, so a leaver's jobs stop. */
  stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>
  /** Looks at each change, send and delete before the person is asked (see second-look.ts). */
  secondLook?: SecondLook
  /** Asks the firm's own model which lines of a text speak to an AI program. Without it only the fixed rules look. */
  readsLines?: (who: TicketSubject, key: string, ask: ModelAsk, signal?: AbortSignal) => Promise<DoorAnswer>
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
  /** Only put the question to the person, if it needs one. What would simply run is answered `not-asked` and does not run. */
  onlyAsk?: boolean
  /** The person's Stop, or a lost claim. It ends reading and drafting; a change or send is left to finish. */
  signal?: AbortSignal
}

export type GateAnswer =
  // `at` is when it ended, as stored, so the engine may tell the time and still read the same on a second run.
  // `left`: how many more steps the job had after this one, as stored with it.
  // `changed`: the person put other words on the card before they said yes. This is what went out.
  | { status: 'done'; actionId: string; result: unknown; cover?: Cover; changed?: Readonly<Record<string, unknown>>; at?: string; left?: number }
  /** `aside`: the card was set aside, and the coworker goes on beside it. What it was told then stays so in its talk. */
  | { status: 'waiting'; actionId: string; why: string; aside?: true }
  /** `words`: what the person wrote with their no. */
  | { status: 'refused'; actionId: string | null; why: string; message: string; words?: string; at?: string; left?: number }
  /** `said`: the tool's own words about it. Outside text, so only ever shown as data. */
  | { status: 'failed'; actionId: string; why: string; said?: string; at?: string; left?: number }
  | { status: 'unsure'; actionId: string; said?: string; at?: string; left?: number }

export interface JobRow {
  /** What its model reads at once, in tokens. Set at the first run. */
  room?: number | null
  id: string
  organizationId: string
  userId: string
  projectId: string | null
  parentJobId?: string | null
  scheduleId?: string | null
  /** What it may do at most, when nobody watches it. */
  mode?: JobMode | null
  standing?: unknown
  coworkerId: string
  status: string
  label: number
  sawOutsideText: boolean
  steps: number
  maxSteps: number
  deadlineAt: Date
  planFirst?: 'asked' | 'agreed' | null
  leaseUntil?: Date | null
  /** Which claim of the job this is. A run that lost its claim may start nothing more. */
  runs?: number
}

export interface ActionRow {
  asked?: string | null
  /** The details the person changed on the card, by name. */
  edited?: string[] | null
  stepsLeft?: number | null
  cover?: Cover | null
  undoes?: string | null
  told?: boolean
  looks?: number
  lookAt?: Date | null
  clearedAt?: Date | null
  /** The card was set aside; `asideTold`: the coworker has heard how it ended. */
  asideAt?: Date | null
  asideTold?: Date | null
  /** Words were taken out because the person had them forgotten: it is known by its step alone. */
  wipedAt?: Date | null
  id: string
  organizationId: string
  jobId: string
  requestKey: string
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
  words?: string | null
  fit?: Fit | null
  fitWhy?: string | null
  /** What code found out before the person was asked. */
  notes?: CardNote[] | null
  /** Figures and dates in it that stand in nothing that was read or that the person wrote. */
  nowhere?: string[]
  createdAt?: Date
  finishedAt?: Date | null
}

export const DEFAULT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000
export const DEFAULT_TOOL_TIMEOUT_MS = 2 * 60 * 1000
const MAX_ARGS_CHARS = 256 * 1024
const MAX_RESULT_CHARS = 1024 * 1024
const MAX_SAID = 4000
const LOOK_TIMEOUT_MS = 30_000
const NOTE_TIMEOUT_MS = 25_000
const LINES_TIMEOUT_MS = 60_000
const ENDED = ['done', 'failed', 'stopped']
/** Actions may only start while a job is in one of these. */
const REQUEST_STATES = ['planning', 'working']
/** Also while it waits in line: a card that was set aside can be answered at any moment. */
const EXECUTE_STATES = ['queued', 'planning', 'working', 'waiting']

const hasEffect = (r: Risk): boolean => r === 'C' || r === 'S' || r === 'X'
export const knownHash = (v: string): string => sha256Hex(`known.${v.trim()}`)

export class Gate {
  private readonly now: () => number
  private readonly approvalTtlMs: number
  private readonly toolTimeoutMs: number
  private readonly lookAfter: readonly number[]

  constructor(private readonly cfg: GateConfig) {
    this.now = cfg.now ?? Date.now
    this.approvalTtlMs = cfg.approvalTtlMs ?? DEFAULT_APPROVAL_TTL_MS
    this.toolTimeoutMs = cfg.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS
    this.lookAfter = cfg.lookAfterMs ?? LOOK_AFTER_MS
  }

  async request(req: GateRequest): Promise<GateAnswer> {
    const answer = await this.decideAndRun(req)
    return answer.status === 'unsure' ? this.tellUnsure(req.ticket, answer.actionId) : answer
  }

  /** From here on the coworker's talk says "not sure" at this place, also on a second run. What Forge finds out later comes as news. */
  private async tellUnsure(ticket: string, actionId: string): Promise<GateAnswer> {
    const t = verifyTicket(ticket, 'gate', this.cfg.keys, this.now())
    return this.cfg.db.tx(async (q) => {
      const a = t.ok ? await lockAction(q, t.claims.orgId, actionId) : null
      if (!a) return refusal(actionId, 'not-found', 'That request no longer exists.')
      if (a.status !== 'unsure') return answerOf(a)
      await q(`UPDATE "CoworkerAction" SET "told" = true WHERE "organizationId" = $1 AND "id" = $2`, a.organizationId, a.id)
      return answerOf({ ...a, told: true })
    })
  }

  private async decideAndRun(req: GateRequest): Promise<GateAnswer> {
    const t = verifyTicket(req.ticket, 'gate', this.cfg.keys, this.now())
    if (!t.ok) return refusal(null, `ticket-${t.reason}`, 'This job is not signed in to Forge.')
    if (typeof req.requestKey !== 'string' || !/^[\w.:-]{1,200}$/.test(req.requestKey)) {
      return refusal(null, 'bad-request-key', 'The step has no valid id.')
    }
    const told = await this.toldBefore(t.claims, req)
    if (told) return told
    const def = this.cfg.tools.find(String(req.tool), String(req.action))
    if (!def) return this.refuseUnstored(t.claims, req, 'unknown-action', 'That tool or action does not exist.')
    if (this.cfg.mayUse && !(await this.cfg.mayUse(t.claims.coworkerId, req.tool, req.action, { orgId: t.claims.orgId, userId: t.claims.userId }))) {
      return this.refuseUnstored(t.claims, req, 'not-your-tool', 'This coworker does not have that tool.')
    }
    const filled = def.longText ? await fillIn(this.cfg.db, t.claims, req.args) : { args: req.args, missing: null }
    if (filled.missing) return this.refuseUnstored(t.claims, req, 'bad-arguments', `${filled.missing} is not a finished step of this job, so its text cannot be put in.`)
    const parsed = def.args.safeParse(filled.args)
    if (!parsed.success) return this.refuseUnstored(t.claims, req, 'bad-arguments', shortIssues(parsed.error.issues))
    const ready = def.prepare ? await this.prepared(t.claims, req, def, parsed.data) : { args: parsed.data, failed: null }
    if (ready.failed && req.signal?.aborted) return refusal(null, 'stopped', 'The job was stopped.')
    let text: string
    try {
      text = canonicalJson(ready.args)
    } catch {
      return this.refuseUnstored(t.claims, req, 'bad-arguments', 'The details contain something that cannot be stored.')
    }
    if (text.length > MAX_ARGS_CHARS) return this.refuseUnstored(t.claims, req, 'too-large', 'The details are too long.')

    const { looked, noted } = ready.failed ? { looked: null, noted: null } : await this.lookFirst(t.claims, req, def, ready.args)
    // Stopped while it was being looked at: nothing is stored, so another run can still have it looked at properly.
    if ((looked || noted) && req.signal?.aborted) return refusal(null, 'stopped', 'The job was stopped.')
    const nowhere = ready.failed ? [] : await this.nowhereFirst(t.claims, req, def, ready.args)
    // A coworker without a browser of its own cannot try that one first.
    const hasOwn = goesToTheirs(req.tool, req.action, ready.args) && this.cfg.tools.find('site', 'open') !== null &&
      (!this.cfg.mayUse || (await this.cfg.mayUse(t.claims.coworkerId, 'site', 'open', { orgId: t.claims.orgId, userId: t.claims.userId })))
    const step = await this.cfg.db.tx((q) => this.admit(q, t.claims, req, def, ready.args, looked, noted, nowhere, ready.failed, hasOwn))
    if ('answer' in step) return step.answer
    return this.run(step.action, step.job, def, false, req.signal)
  }

  /** What the program itself adds to the details. A second run of the job reads what was stored, and looks at nothing again. */
  private async prepared(c: TicketClaims, req: GateRequest, def: ActionDef<unknown>, args: unknown): Promise<{ args: unknown; failed: string | null }> {
    const first = await this.cfg.db.tx(async (q): Promise<{ seen: unknown } | { job: JobRow | null }> => {
      const [seen] = await q<{ args: unknown }>(`SELECT "args" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3`, c.orgId, c.jobId, req.requestKey)
      if (seen) return { seen: seen.args }
      const [job] = await q<JobRow>(`SELECT * FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3`, c.orgId, c.jobId, c.userId)
      return { job: job && job.planFirst !== 'asked' && !(await this.blockedState(q, job, req.tool, new Date(this.now()), REQUEST_STATES)) ? job : null }
    })
    if ('seen' in first) {
      const same = isRecord(first.seen) && isRecord(args) && canonicalJson(Object.fromEntries(Object.keys(args).map((k) => [k, (first.seen as Record<string, unknown>)[k]]))) === canonicalJson(args)
      return { args: same ? first.seen : args, failed: null }
    }
    // Refused below anyway; and if that changed in this very moment, nothing goes to the person without the program's own part.
    if (!first.job || def.refuse?.(args)) return { args, failed: 'not-looked-at' }
    const abort = new AbortController()
    const stop = (): void => abort.abort()
    if (req.signal?.aborted) stop(); else req.signal?.addEventListener('abort', stop, { once: true })
    const id = `${c.jobId}.${req.requestKey}.ready`
    const ctx: ToolContext = { orgId: c.orgId, userId: c.userId, projectId: c.projectId, coworkerId: c.coworkerId, jobId: c.jobId, actionId: id, idempotencyKey: id, signal: abort.signal, shown: shownFor(first.job.room ?? DEFAULT_ROOM) }
    try {
      return { args: await withTimeout(this.toolTimeoutMs, abort, () => def.prepare!(args, ctx)), failed: null }
    } catch (e) {
      return { args, failed: e instanceof NotDoneError ? e.message : e instanceof ToolTimeout ? 'timeout' : 'tool-error' }
    } finally {
      req.signal?.removeEventListener('abort', stop)
    }
  }

  /**
   * What this step was told the first time, before anything else is looked at. Since then the tool may have been taken
   * away, or an update of Forge may read its details in another way; but what was sent stays sent.
   */
  private async toldBefore(c: TicketClaims, req: GateRequest): Promise<GateAnswer | null> {
    const q = quick(this.cfg.db)
    const mine = `JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId" AND j."userId" = $4 AND j."coworkerId" = $5 AND j."projectId" IS NOT DISTINCT FROM $6
       WHERE a."organizationId" = $1 AND a."jobId" = $2 AND a."requestKey" = $3`
    const who = [c.orgId, c.jobId, req.requestKey, c.userId, c.coworkerId, c.projectId] as const
    const [[a], [r]] = await Promise.all([
      q<ActionRow>(`SELECT a.* FROM "CoworkerAction" a ${mine}`, ...who),
      q<{ why: string; message: string }>(`SELECT a."why", a."message" FROM "CoworkerRefused" a ${mine}`, ...who),
    ])
    if (a && !hasEffect(a.risk)) return inTalk(a)
    // An older row without it is compared further on, by its checked details.
    // Words taken out because the person had them forgotten: its details no longer add up, it is known by its step.
    if (a) return a.wipedAt ? inTalk(a) : !a.asked ? null : a.asked === askedHash(req.tool, req.action, req.args) ? inTalk(a) : refusal(a.id, 'request-key-reused', 'That step id was already used for something else.')
    return r ? refusal(null, r.why, r.message) : null
  }

  /** What code finds out first, then the second look; both outside any lock, because they take their time. Nothing for what will not be asked, or was asked already. */
  private async lookFirst(c: TicketClaims, req: GateRequest, def: ActionDef<unknown>, args: unknown): Promise<{ looked: Looked | null; noted: Noted | null }> {
    const none = { looked: null, noted: null }
    const second = this.cfg.secondLook
    const open = def.risk === 'S' && mayHaveOpen(args)
    if ((!second && !def.before && !open) || !hasEffect(def.risk) || def.waitsForAnswer || def.refuse?.(args)) return none
    const wanted = await this.cfg.db.tx(async (q) => {
      const [job] = await q<JobRow & { seen: boolean }>(`SELECT j.*, EXISTS (SELECT 1 FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" = $2 AND a."requestKey" = $3) AS "seen" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" = $2 AND j."userId" = $4`, c.orgId, c.jobId, req.requestKey, c.userId)
      const now = new Date(this.now())
      if (!job || job.seen || job.planFirst === 'asked' || (await this.blockedState(q, job, req.tool, now, REQUEST_STATES))) return null
      const [root] = await q<{ id: string }>(`${JOB_FAMILY} SELECT "id" FROM root`, c.orgId, c.jobId)
      return wantedOf(q, c.orgId, root?.id ?? c.jobId, now)
    })
    if (!wanted) return none
    const gap = open ? leftOpen(args, (await ownWords(this.cfg.db, c)).map((w) => w.text)) : null
    if (gap?.stop) return { looked: null, noted: gap }
    const before = def.before ? await this.noteFirst(def, args, c, wanted.now, req.signal) : null
    const noted = gap && gap.notes.length > 0 ? { ...before, notes: [...gap.notes, ...(before?.notes ?? [])] } : before
    if (!second || noted?.stop) return { looked: null, noted }
    const { ask, whole } = lookAsk(wanted, { tool: `${req.tool}.${req.action}`, summary: def.summary(args), args })
    const look = (key: string, a: typeof ask): ReturnType<typeof second.ask> => second.ask(c, `${key}:${req.requestKey}`, a, req.signal).catch(() => ({ ok: false as const, why: 'model-failed' as const, message: '' }))
    const said = await look('fits', ask)
    const again = lookAgain(said, ask)
    const looked = readLook(again ? await look('fits2', again) : said, whole)
    return { noted, looked: await this.cfg.db.tx((q) => houseWords(q, c.orgId, args, looked)) }
  }

  /** A check that fails never stops the work, and never goes unsaid. */
  private async noteFirst(def: ActionDef<unknown>, args: unknown, c: TicketClaims, now: Date, outer?: AbortSignal): Promise<Noted> {
    const abort = new AbortController()
    try {
      return await withTimeout(NOTE_TIMEOUT_MS, abort, () => def.before!(args, { orgId: c.orgId, userId: c.userId, projectId: c.projectId, coworkerId: c.coworkerId, jobId: c.jobId, signal: outer ? AbortSignal.any([abort.signal, outer]) : abort.signal, now }))
    } catch { return { notes: [{ kind: 'warn', text: 'Forge could not check this one beforehand. Read it closely.' }] } }
  }

  /** Read outside the lock too: a long job has much to look through. */
  private async nowhereFirst(c: TicketClaims, req: GateRequest, def: ActionDef<unknown>, args: unknown): Promise<string[]> {
    if (!hasEffect(def.risk) || def.waitsForAnswer || def.refuse?.(args)) return []
    return this.cfg.db.tx(async (q) => {
      const [root] = await q<{ id: string }>(`${JOB_FAMILY} SELECT r."id" FROM root r JOIN "CoworkerJob" j ON j."id" = $2 AND j."organizationId" = $1 AND j."userId" = $3`, c.orgId, c.jobId, c.userId)
      return root ? nowhereIn(q, c.orgId, root.id, def.told ? def.told(args) : args, new Date(this.now())) : []
    })
  }

  /** Stores and records the decision. Returns the action to run now, or the answer. */
  private async admit(
    q: Query, c: TicketClaims, req: GateRequest, def: ActionDef<unknown>, args: unknown, looked: Looked | null, noted: Noted | null, nowhere: readonly string[], unready: string | null = null, hasOwn = false,
  ): Promise<{ answer: GateAnswer } | { action: ActionRow; job: JobRow }> {
    const now = new Date(this.now())
    const job = await lockJob(q, c.orgId, c.jobId)
    if (!job || job.userId !== c.userId || job.projectId !== c.projectId || job.coworkerId !== c.coworkerId) {
      await appendRecord(q, { orgId: c.orgId, event: 'refused', jobId: c.jobId, actorId: c.coworkerId, summary: `ticket does not match the job: ${req.tool}.${req.action}` }, now)
      return { answer: refusal(null, 'ticket-does-not-match-job', 'This job is not signed in to Forge.') }
    }
    if (c.run !== undefined && job.runs !== c.run) return { answer: refusal(null, 'job-taken-over', 'Another worker has taken this job over.') }
    const hash = actionHash({ ...c, tool: req.tool, action: req.action, args })
    const [seen] = await q<ActionRow>(
      `SELECT * FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3`, c.orgId, c.jobId, req.requestKey,
    )
    if (seen) {
      if (seen.hash !== hash && !seen.wipedAt && hasEffect(seen.risk)) return { answer: refusal(seen.id, 'request-key-reused', 'That step id was already used for something else.') }
      return { answer: inTalk(seen) }
    }
    const sameAs = sameHash(req.tool, req.action, args, [...(def.passing ?? []), ...(def.passingAfterNo ?? [])])
    const form = formMark(def, args)
    const toWhom = [...whomHashes(def, args), ...(form ? [form] : [])]
    const out = def.outgoing?.(args) ?? []
    // All that has to be read for the decision, in one trip. The job is locked meanwhile.
    const at = together(q)
    const [stopped, rules, held, unknownOutgoing, ownWords, unknownPlaces, repeat, samePerson, askFirst] = await Promise.all([
      this.blockedState(at, job, req.tool, now, REQUEST_STATES, def.ownNotes),
      matchRules(at, c.orgId, c.userId, req.tool, req.action, def.place?.(args) ?? null, now),
      noHolds(at, job, req.tool, req.action, args, sameAs, form),
      countUnknown(at, job, out.map((o) => o.value)),
      onlyOwnWords(at, job, out),
      countUnknown(at, job, out.filter((o) => o.kind !== 'search-words').map((o) => o.value)),
      hasEffect(def.risk) ? askedBefore(at, job, req.tool, req.action, args, sameAs, def.passingAfterNo ?? []) : false,
      toWhom.length > 0 ? wroteBefore(at, job, req.tool, req.action, toWhom, def.form !== undefined) : false,
      asksFirst(at, c, req.action, { tool: req.tool, args, projectId: c.projectId }),
    ])
    if (stopped) {
      await appendRecord(q, { orgId: c.orgId, event: 'refused', jobId: job.id, actorId: c.coworkerId, summary: `${stopped.why}: ${req.tool}.${req.action}` }, now)
      return { answer: refusal(null, stopped.why, stopped.message) }
    }
    const wouldAsk = unknownOutgoing > 0 && job.sawOutsideText && LABELS[job.label] === 'private' && def.risk === 'R' && out.every((o) => o.kind === 'search-words')
    const harmless = wouldAsk && (await nothingPrivate(q, job, out.map((o) => o.value), knownHash))
    const misfit = looked?.fit === 'no' && !(await personDecides(q, job.organizationId, job.id))
    const first = (await nobodyWatches(q, job, req, def)) ?? ((await helpedAlready(q, job, req.tool, req.action, args)) ? { kind: 'refuse' as const, why: 'person-did-this' as const } : null) ?? (await planOrQuestion(q, job, req, def, args)) ?? (await this.sentBack(q, job, looked)) ?? held ?? (await waitsAlready(q, job, req.tool, req.action, args, sameAs)) ?? ((typeof def.once === 'function' ? def.once(args) : def.once) ? await onceDone(q, job, req.tool, req.action, args, sameAs, form) : null) ?? ((await restingSite(q, { organizationId: c.orgId, id: job.id }, def, args)) ? { kind: 'refuse' as const, why: 'site-resting' as const } : null) ?? (hasOwn && (await ownFirst(q, job, req.tool, req.action, args)) ? { kind: 'refuse' as const, why: 'own-browser-first' as const } : null) ?? ((await standsStill(q, job, req.tool, req.action, args, now)) ? { kind: 'refuse' as const, why: 'page-stands-still' as const } : null) ?? decide({
      risk: def.risk,
      refusal: def.refuse?.(args) ?? null,
      label: LABELS[job.label] ?? 'private',
      sawOutsideText: job.sawOutsideText,
      outsideFirm: (def.outsideFirm?.(args) ?? false) || noted?.outside === true,
      unknownOutgoing, ownWords, unknownPlaces, nothingPrivate: harmless,
      // A standing yes is for what the person asked for, nothing else.
      allowRule: rules.allow && (looked === null || looked.fit === 'fits') && !noted?.notes.some((n) => n.kind === 'warn'),
      repeat, samePerson,
      seniorUserId: rules.senior,
      askFirst,
    })
    const decision = first.kind === 'ask' && req.tool === 'web' && def.risk === 'R' ? (await noMoreLooks(q, job, args)) ?? first : first
    if (req.onlyAsk && decision.kind === 'allow') return { answer: refusal(null, 'not-asked', 'This would run without a question. It waits for its turn.') }
    const costs = def.ownNotes ? 0 : 1
    await q(`UPDATE "CoworkerJob" SET "steps" = "steps" + $4::int, "updatedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, c.orgId, job.id, now.toISOString(), costs)
    // It could not be made ready, or it holds a certain mistake: nobody is asked, and the coworker can put it right.
    const mistake = decision.kind === 'refuse' ? null : unready ?? noted?.stop ?? null
    const status = mistake ? 'failed' : decision.kind === 'allow' ? 'running' : decision.kind === 'ask' ? 'waiting' : 'refused'
    const action = await insertAction(q, {
      orgId: c.orgId, jobId: job.id, requestKey: req.requestKey, tool: req.tool, action: req.action, risk: def.risk, args, hash,
      summary: def.summary(args), status, reason: mistake ?? decision.why, now, looked, notes: noted?.notes ?? [], nowhere, sameAs, toWhom, finishedAt: mistake !== null && mistake === unready ? now : null,
      asked: askedHash(req.tool, req.action, req.args), stepsLeft: Math.max(0, job.maxSteps - job.steps - costs),
      needsStepUp: decision.kind === 'ask' && decision.needsStepUp,
      seniorUserId: decision.kind === 'ask' ? decision.seniorUserId : null,
      expiresAt: decision.kind === 'ask' && !mistake ? new Date(now.getTime() + (def.leadAnswers ? LEAD_ANSWER_MS : def.waitsForAnswer ? Math.max(this.approvalTtlMs, QUESTION_TTL_MS) : this.approvalTtlMs)) : null,
    })
    // While the second look only warns, it is counted what it would have sent back.
    if (misfit && decision.kind === 'ask' && !mistake) await noteWouldHave(q, { orgId: c.orgId, jobId: job.id, step: action.id, rule: 'second-look', would: 'refuse' }, now)
    if (decision.kind === 'ask' && !mistake) await instead(q, job, action, toWhom, now)
    const event = mistake !== null && mistake === unready ? 'failed' : mistake ? 'refused' : decision.kind === 'allow' ? 'started' : decision.kind === 'ask' ? 'asked' : 'refused'
    await appendRecord(q, { orgId: c.orgId, event, jobId: job.id, actionId: action.id, actorId: c.coworkerId, summary: `${req.tool}.${req.action}: ${action.summary} (${mistake ?? decision.why})${looked ? `, second look: ${looked.fit}` : ''}`, contentHash: hash }, now)
    if (def.leadAnswers && decision.kind === 'ask' && (await askedTheLead(q, job)) > MOST_QUESTIONS) {
      await setStatus(q, action, 'done', 'asked-enough', now, NO_ANSWER)
      return { answer: answerOf({ ...action, status: 'done', result: NO_ANSWER, finishedAt: now }) }
    }
    return decision.kind === 'allow' && !mistake ? { action, job } : { answer: answerOf(action) }
  }

  private async sentBack(q: Query, job: JobRow, looked: Looked | null): Promise<PolicyDecision | null> {
    if (looked?.fit !== 'no' || !this.cfg.secondLook?.strict || (await personDecides(q, job.organizationId, job.id))) return null
    return { kind: 'refuse', why: 'does-not-fit' }
  }

  /** Runs one action a person said yes to. Only one caller can win; everyone else gets the stored answer. */
  async executeApproved(orgId: string, actionId: string): Promise<GateAnswer> {
    const claim = await this.cfg.db.tx(async (q): Promise<{ answer: GateAnswer } | { action: ActionRow; job: JobRow; def: ActionDef<unknown>; still: unknown }> => {
      const now = new Date(this.now())
      const [ref] = await q<{ jobId: string }>(`SELECT "jobId" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2`, orgId, actionId)
      const job = ref ? await lockJob(q, orgId, ref.jobId) : null
      const action = job ? await lockAction(q, orgId, actionId) : null
      if (!job || !action) return { answer: refusal(null, 'not-found', 'That request does not exist.') }
      if (action.status !== 'approved') return { answer: answerOf(action) }
      const def = this.cfg.tools.find(action.tool, action.action)
      // A change can be taken back after the job has ended: the yes for it is fresh.
      const blocked = await this.blockedState(q, job, action.tool, now, action.undoes ? null : EXECUTE_STATES)
      const late = action.expiresAt !== null && now >= action.expiresAt
      const left = action.approvedBy !== null && !(await this.cfg.stillHere(q, orgId, action.approvedBy))
      // A firm may have made a rule while the card was up: then the yes of the wrong person is no yes.
      const undoes = action.undoes
      const senior = !def ? null : undoes ? await seniorOfUndo(q, orgId, job.userId, { ...action, undoes }, now) : (await matchRules(q, orgId, job.userId, action.tool, action.action, null, now)).senior
      const newRule = senior !== null && senior !== action.approvedBy
      if (!def || def.risk !== action.risk || blocked || late || left || newRule) {
        const why = late ? 'expired' : blocked?.why ?? (left ? 'person-left' : newRule ? 'rule-changed' : 'tool-changed')
        await setStatus(q, action, late ? 'expired' : 'cancelled', why, now)
        await appendRecord(q, { orgId, event: late ? 'expired' : 'cancelled', jobId: job.id, actionId, actorId: 'gate', summary: `${action.summary} (${why})`, contentHash: action.hash }, now)
        return { answer: refusal(actionId, why, 'Nothing was done. It needs a new yes.') }
      }
      await q(`UPDATE "CoworkerAction" SET "status" = 'running', "startedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, orgId, actionId, now.toISOString())
      await appendRecord(q, { orgId, event: 'started', jobId: job.id, actionId, actorId: job.coworkerId, summary: action.summary, contentHash: action.hash }, now)
      const [undone] = action.undoes ? await q<{ still: unknown }>(`SELECT "wayBack"->'still' AS still FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2`, orgId, action.undoes) : []
      return { action, job, def, still: undone?.still ?? null }
    })
    if ('answer' in claim) return claim.answer
    return this.run(claim.action, claim.job, claim.def, true, undefined, claim.still)
  }

  /** `still`: for an undo, how the coworker left the thing. If somebody changed it since, their change is not wiped. */
  private async run(action: ActionRow, job: JobRow, def: ActionDef<unknown>, recheck = false, outer?: AbortSignal, still: unknown = null): Promise<GateAnswer> {
    const abort = new AbortController()
    const stop = (): void => abort.abort()
    if (!hasEffect(def.risk)) { if (outer?.aborted) stop(); else outer?.addEventListener('abort', stop, { once: true }) }
    const ctx: ToolContext = {
      orgId: job.organizationId, userId: job.userId, projectId: job.projectId, coworkerId: job.coworkerId, jobId: job.id,
      actionId: action.id, idempotencyKey: action.id, signal: abort.signal, shown: shownFor(job.room ?? DEFAULT_ROOM),
    }
    let outcome: ToolOutcome
    let begun = false
    let since: string | null = null
    try {
      outcome = await withTimeout(this.limitOf(def), abort, async () => {
        since = still !== null && def.changedSince ? await def.changedSince(still, action.args, ctx) : null
        if (since !== null) throw new NotDoneError('changed-since')
        if (recheck && def.recheck && (await def.recheck(action.args, ctx)) !== 'same') throw new NotDoneError('changed-since-yes')
        if (abort.signal.aborted) throw new NotDoneError('timeout')
        begun = true
        return def.run(action.args, ctx)
      })
    } catch (err) {
      if (err instanceof StillGoing) return answerOf({ ...action, status: 'running' })
      const said = err instanceof ToolSaid ? err : null
      const notDone = err instanceof NotDoneError || said?.happened === 'no' || !begun || !hasEffect(def.risk)
      const why = err instanceof NotDoneError ? err.message : err instanceof ToolTimeout ? 'timeout' : said ? (said.keep ? 'tool-asks' : 'tool-said') : 'tool-error'
      if (why === 'tool-error') this.cfg.brokeOff?.(`${action.tool}.${action.action}`, err)
      const ended = await this.finish(action, job, notDone ? 'failed' : 'unsure', why, said ? { result: { said: said.said.slice(0, MAX_SAID), keep: said.keep }, label: 'private', outsideText: true } : since !== null ? { result: { said: `Nothing was taken back, because it was changed since: ${since}`.slice(0, MAX_SAID) }, label: 'private', outsideText: true } : null)
      if (ended.status !== 'unsure' || !def.check) return ended
      // The first look is soon enough to wait for: then most coworkers never hear "not sure" at all.
      await pause(this.lookAfter[0] ?? 0, outer)
      return (await this.lookBack(job.organizationId, action.id, true)) ?? ended
    } finally {
      outer?.removeEventListener('abort', stop)
    }
    const odd = def.returns?.safeParse(outcome.result).error
    // Only the shape is told. The words themselves may be private and never go to a log.
    if (odd) this.cfg.oddResult?.(`${action.tool}.${action.action}`, odd.issues.slice(0, 5).map((i) => `${i.path.map(String).join('.') || 'all of it'}: ${i.code}`).join('; '))
    if (outcome.undo && !guarded(this.cfg.tools, outcome.undo)) this.cfg.oddResult?.(`${action.tool}.${action.action}`, 'its undo does not look at what others changed since, so none is offered')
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

  /** The lines are as private as the answer they stand in, so the job is marked first: then the door asks only a model that may see them. */
  private lineCheck(action: ActionRow, job: JobRow, came: ToolOutcome): AskAside | undefined {
    const ask = this.cfg.readsLines
    if (!ask) return undefined
    let marked: Promise<unknown> | null = null
    const mark = (): Promise<unknown> => this.cfg.db.tx((q) => q(`UPDATE "CoworkerJob" SET "label" = GREATEST("label", $3::smallint) WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id, labelRank(parseLabel(came.label))))
    const who = { orgId: job.organizationId, userId: job.userId, projectId: job.projectId, jobId: job.id, coworkerId: job.coworkerId }
    return async (n, lines) => {
      await (marked ??= mark())
      return ask(who, `planted:${action.id}:${n}`, lines, AbortSignal.timeout(LINES_TIMEOUT_MS))
    }
  }

  private async finish(
    action: ActionRow, job: JobRow, status: 'done' | 'failed' | 'unsure' | 'refused', why: string | null, came: ToolOutcome | null,
  ): Promise<GateAnswer> {
    // Here every answer of every tool comes by, so no tool can forget to have it cleaned (S15).
    // What an earlier step brought was cleaned when it came. A second time could only take away what belongs there, such as "sent": true.
    const cleaned = came && (came.outsideText ?? true) && action.tool !== 'results' ? (came.agreed ? cleanResult(came.result) : await cleanWithModel(came.result, this.lineCheck(action, job, came), came.ownLines, action.tool === 'team' ? (lines) => this.cfg.db.tx((q) => clearedBefore(q, { orgId: job.organizationId, jobId: job.id }, lines)) : undefined)) : null
    const outcome = came && cleaned ? { ...came, result: cleaned.value } : came
    const planted = cleaned && cleaned.found.length > 0 ? ' (words for AI programs were left out)' : ''
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const orgId = job.organizationId
      // The person reads about an "Undo" in the job they started, also when a helper did the step.
      if (action.undoes) await lockAbove(q, orgId, job.id)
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
        const back = status === 'done' ? wayBackOf(this.cfg.tools, action.risk === 'D' && this.cfg.tools.find(action.tool, action.action)?.lasting ? 'C' : action.risk, outcome.undo) : null
        await q(`UPDATE "CoworkerAction" SET "outside" = $3::boolean, "cover" = $4::jsonb, "proof" = $5, "wayBack" = $6::jsonb WHERE "organizationId" = $1 AND "id" = $2`, orgId, action.id, outcome.outsideText ?? true,
          outcome.cover ? JSON.stringify(outcome.cover) : null, status === 'done' ? proofLine(outcome.proof) : null, back ? JSON.stringify(back) : null)
        await rememberKnown(q, orgId, job.id, outcome.known ?? [])
      }
      await setStatus(q, action, status, why, now, result)
      if (status === 'unsure') await this.planLook(q, action, now)
      if (status === 'done' && action.undoes) await tellUndone(q, job, action.undoes, now)
      if (status === 'failed' && action.undoes) await tellPerson(q, job, why === 'changed-since' && isRecord(result) && typeof result.said === 'string' ? result.said : NOT_UNDONE, now)
      await appendRecord(q, { orgId, event: status, jobId: job.id, actionId: action.id, actorId: job.coworkerId, summary: `${action.summary}${why ? ` (${why})` : ''}${planted}`, contentHash: action.hash }, now)
      return answerOf({ ...action, status, reason: why, result, cover: outcome?.cover ?? null, finishedAt: now })
    })
  }

  private async blockedState(q: Query, job: JobRow, tool: string, now: Date, states: readonly string[] | null, free = false): Promise<{ why: string; message: string } | null> {
    if (states && !states.includes(job.status)) return { why: `job-${job.status}`, message: 'This job is not running.' }
    const [here, closed, off] = await Promise.all([this.cfg.stillHere(q, job.organizationId, job.userId), isClosed(q, job, tool), switchedOff(q, job, tool)])
    if (!here) return { why: 'person-left', message: 'The person this job belongs to can no longer use coworkers.' }
    if (states && now >= job.deadlineAt) return { why: 'job-out-of-time', message: 'This job has used its time.' }
    if (states === REQUEST_STATES && !free && job.steps >= job.maxSteps) return { why: 'job-out-of-steps', message: 'This job has used all its steps.' }
    if (closed) return { why: 'closed-for-you', message: 'An admin has closed this for this person.' }
    return off ? { why: 'switched-off', message: 'An admin has turned this off.' } : null
  }

  private async refuseUnstored(c: TicketClaims, req: GateRequest, why: string, message: string): Promise<GateAnswer> {
    const now = new Date(this.now())
    return this.cfg.db.tx(async (q) => {
      const job = await lockJob(q, c.orgId, c.jobId)
      // The run that has the job now may still have this tool: it must not find our no.
      if (c.run !== undefined && job && job.runs !== c.run) return refusal(null, 'job-taken-over', 'Another worker has taken this job over.')
      // This touches the job, and the job always comes before the record: the other way round, two at once can block each other.
      await q(`INSERT INTO "CoworkerRefused" ("organizationId","jobId","requestKey","why","message","createdAt") SELECT "organizationId","id",$4,$5,$6,$7::timestamptz FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 ON CONFLICT DO NOTHING`, c.orgId, c.jobId, c.userId, req.requestKey, why, message, now.toISOString())
      await appendRecord(q, { orgId: c.orgId, event: 'refused', jobId: c.jobId, actorId: c.coworkerId, summary: `${why}: ${String(req.tool).slice(0, 80)}.${String(req.action).slice(0, 80)}` }, now)
      return refusal(null, why, message)
    })
  }

  /** Reading that asks a model may have to wait in its line. */
  private limitOf(def: ActionDef<unknown> | null | undefined): number {
    return def?.asksModel && def.risk === 'R' ? 5 * this.toolTimeoutMs : this.toolTimeoutMs
  }

  /** Closes what time or a crash left open. Never repeats anything: an interrupted change or send becomes "not sure". */
  async sweep(orgId: string): Promise<{ expired: number; failed: number; unsure: number }> {
    const cutoff = new Date(this.now() - 2 * this.toolTimeoutMs).toISOString()
    const open = await this.cfg.db.tx((q) =>
      q<{ id: string; jobId: string }>(
        `SELECT "id", "jobId" FROM "CoworkerAction" WHERE "organizationId" = $1 AND
           (("status" IN ('waiting','approved') AND "expiresAt" <= $2::timestamptz) OR ("status" = 'running' AND "startedAt" <= $3::timestamptz AND NOT ${STILL_AT_IT}))
         ORDER BY "jobId", "id" LIMIT 500`,
        orgId, new Date(this.now()).toISOString(), cutoff, new Date(this.now() - LOST_MS).toISOString(),
      ),
    )
    const count = { expired: 0, failed: 0, unsure: 0 }
    const broken: unknown[] = []
    for (const o of open) {
      const one = this.cfg.db.tx(async (q) => {
        const now = new Date(this.now())
        const job = await lockJob(q, orgId, o.jobId)
        const a = await lockAction(q, orgId, o.id)
        if (!a) return
        const overdue = (a.status === 'waiting' || a.status === 'approved') && a.expiresAt !== null && now >= a.expiresAt
        const lost = a.status === 'running' && a.startedAt !== null && a.startedAt.getTime() <= now.getTime() - 2 * this.limitOf(this.cfg.tools.find(a.tool, a.action))
        if (!overdue && !lost) return
        const guess = overdue && this.cfg.tools.find(a.tool, a.action)?.leadAnswers
        const to = overdue ? 'expired' : hasEffect(a.risk) ? 'unsure' : 'failed'
        // Nobody answered the helper: it goes on with its own guess.
        await setStatus(q, a, guess ? 'done' : to, guess ? 'no-answer' : overdue ? 'expired' : 'interrupted', now, guess ? NO_ANSWER : null)
        if (to === 'unsure') await this.planLook(q, a, now)
        // The clean-up may come before the job is taken up again. A read is then simply done again, as in closeInterrupted; not
        // while somebody works on the job, because the coworker may have been told already.
        const alone = job?.status !== 'working' || !job.leaseUntil || job.leaseUntil <= now
        if (lost && a.risk === 'R' && !a.approvedBy && alone && (await cutOffBefore(q, a)) < MOST_CUT_OFF) await q(`UPDATE "CoworkerAction" SET "requestKey" = "requestKey" || '#' || "id" WHERE "organizationId" = $1 AND "id" = $2`, orgId, a.id)
        await appendRecord(q, { orgId, event: to, jobId: a.jobId, actionId: a.id, actorId: 'gate', summary: a.summary, contentHash: a.hash }, now)
        count[to] += 1
      })
      // One that cannot be closed must not keep the others open.
      await one.catch((e: unknown) => broken.push(e))
    }
    if (broken.length > 0) throw new AggregateError(broken, `${broken.length} actions could not be closed`)
    return count
  }

  /**
   * Called when a runner takes up a job: whatever its last run left "running" was cut off with it. Reading is simply done
   * again under the same step. A draft counts as not done. A change or send is never repeated: it becomes "not sure".
   * What a person approved is carried out elsewhere and may really be running still, so the clock decides there.
   */
  async closeInterrupted(orgId: string, jobId: string): Promise<number> {
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      await lockJob(q, orgId, jobId)
      const open = await q<ActionRow>(`SELECT * FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "status" = 'running' AND "approvedBy" IS NULL ORDER BY "id" FOR UPDATE`, orgId, jobId)
      for (const a of open) {
        const to = hasEffect(a.risk) ? 'unsure' : 'failed'
        // What takes the whole program down each time is not tried for ever: the coworker reads that, and leaves it.
        const often = a.risk === 'R' && (await cutOffBefore(q, a)) >= MOST_CUT_OFF - 1
        await setStatus(q, a, to, often ? 'broke-off-often' : 'interrupted', now)
        if (to === 'unsure') await this.planLook(q, a, now)
        if (a.risk === 'R' && !often) await q(`UPDATE "CoworkerAction" SET "requestKey" = "requestKey" || '#' || "id" WHERE "organizationId" = $1 AND "id" = $2`, orgId, a.id)
        await appendRecord(q, { orgId, event: to, jobId, actionId: a.id, actorId: 'gate', summary: `${a.summary} (interrupted)`, contentHash: a.hash }, now)
      }
      return open.length
    })
  }

  private async planLook(q: Query, a: Pick<ActionRow, 'organizationId' | 'id' | 'tool' | 'action'>, now: Date): Promise<void> {
    if (!this.cfg.tools.find(a.tool, a.action)?.check) return
    await q(`UPDATE "CoworkerAction" SET "looks" = 0, "lookAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, a.organizationId, a.id, new Date(now.getTime() + (this.lookAfter[0] ?? 0)).toISOString())
  }

  /** Everything that is due for another look, in all firms. Called by the worker. */
  async lookAgain(): Promise<number> {
    await this.finishLate()
    const due = await this.cfg.db.tx((q) => q<{ id: string; o: string }>(`SELECT "id","organizationId" AS o FROM "CoworkerAction" WHERE "lookAt" <= $1::timestamptz ORDER BY "lookAt","id" LIMIT 20`, new Date(this.now()).toISOString()))
    let settled = 0
    const broken: unknown[] = []
    for (const d of due) {
      try { if (await this.lookBack(d.o, d.id)) settled += 1 } catch (e) { broken.push(e) }
    }
    if (broken.length > 0) throw new AggregateError(broken, `${broken.length} looks failed`)
    return settled
  }

  /** Work on a PC that took longer than one answer, and has ended now. The step is closed with what the PC says; then the job wakes. */
  private async finishLate(): Promise<void> {
    const ended = await this.cfg.db.tx((q) => q<{ id: string; o: string; status: 'done' | 'failed' | 'unsure'; said: unknown }>(
      `SELECT a."id", a."organizationId" AS o, c."status", c."result" AS said FROM "CoworkerAction" a JOIN "CoworkerCommand" c ON c."organizationId" = a."organizationId" AND c."actionId" = a."id"
       WHERE a."status" = 'running' AND c."goingAt" IS NOT NULL AND c."status" IN ('done','failed','unsure') ORDER BY c."finishedAt" LIMIT 20`))
    for (const e of ended) {
      const at = await this.cfg.db.tx(async (q) => {
        const [a] = await q<ActionRow>(`SELECT * FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2`, e.o, e.id)
        const [job] = a ? await q<JobRow>(`SELECT * FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, e.o, a.jobId) : []
        return a && job ? { a, job } : null
      })
      if (!at) continue
      let outcome: ToolOutcome | null = null
      if (e.status === 'done') try { outcome = this.cfg.tools.find(at.a.tool, at.a.action)?.late?.(at.a.args, e.said) ?? null } catch { outcome = null }
      const why = String((e.said as { why?: unknown } | null)?.why ?? 'failed-on-computer').slice(0, 100)
      await (outcome ? this.finish(at.a, at.job, 'done', null, outcome) : this.finish(at.a, at.job, e.status === 'failed' ? 'failed' : 'unsure', e.status === 'done' ? 'unreadable-answer' : why, null))
    }
  }

  /** One look; null when it settled nothing. The next one is planned before this one begins, so a crash or a second worker costs one look and nothing more. */
  private async lookBack(orgId: string, actionId: string, waitedHere = false): Promise<GateAnswer | null> {
    const claim = await this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const a = await lockAction(q, orgId, actionId)
      if (!a || a.status !== 'unsure' || !a.lookAt || (!waitedHere && a.lookAt > now)) return null
      const looks = (a.looks ?? 0) + 1
      const next = this.lookAfter[looks]
      await q(`UPDATE "CoworkerAction" SET "looks" = $3::int, "lookAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, orgId, actionId, looks, next === undefined ? null : new Date(now.getTime() + next).toISOString())
      const [job] = await q<JobRow>(`SELECT * FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, orgId, a.jobId)
      const def = this.cfg.tools.find(a.tool, a.action)
      if (!job || !def?.check || !(await this.cfg.stillHere(q, orgId, job.userId)) || (await switchedOff(q, job, a.tool))) return null
      return { a, job, check: def.check, last: next === undefined }
    })
    if (!claim) return null
    const { a, job, check, last } = claim
    const abort = new AbortController()
    const seen = await withTimeout(LOOK_TIMEOUT_MS, abort, () => check(a.args, {
      orgId, userId: job.userId, projectId: job.projectId, coworkerId: job.coworkerId, jobId: job.id, actionId, idempotencyKey: `${actionId}.look`, signal: abort.signal, startedAt: a.startedAt ?? new Date(this.now()), last,
    })).catch((): LookedBack => ({ happened: 'unknown' }))
    if (seen.happened === 'unknown') return null
    return this.settle(orgId, a, seen.happened, seen.said)
  }

  private async settle(orgId: string, seen: ActionRow, happened: 'yes' | 'no' | 'part', said?: string): Promise<GateAnswer> {
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      await lockAbove(q, orgId, seen.jobId)
      const job = (await lockJob(q, orgId, seen.jobId))!
      const a = (await lockAction(q, orgId, seen.id))!
      if (a.status !== 'unsure') return answerOf(a)
      const [status, reason] = happened === 'no' ? (['failed', 'did-not-happen'] as const) : (['done', 'looked-again'] as const)
      // Nobody saw how it was before, so Forge has no way back to offer. The person is told, instead of missing the button.
      const noWayBack = happened !== 'no' && a.risk === 'C' && !a.undoes ? ' It cannot be undone from here: Forge did not see how it was before.' : ''
      const text = newsText(a.requestKey, a.summary, happened, said)
      // It ended when it ended: only what is known about it is new.
      await setStatus(q, a, status, reason, a.finishedAt ?? now, a.told ? a.result : happened === 'no' ? null : { note: text })
      await q(`UPDATE "CoworkerAction" SET "clearedAt" = $3::timestamptz, "lookAt" = NULL WHERE "organizationId" = $1 AND "id" = $2`, orgId, a.id, now.toISOString())
      await appendRecord(q, { orgId, event: status, jobId: a.jobId, actionId: a.id, actorId: 'gate', summary: text, contentHash: a.hash }, now)
      // Whoever was told "not sure" hears it. After a Stop nobody was told, but the person will want to know.
      if (a.undoes) await (status === 'done' ? tellUndone(q, job, a.undoes, now) : tellPerson(q, job, NOT_UNDONE, now))
      else if (a.told || a.asideTold || ENDED.includes(job.status)) await this.news(q, job, a, status, newsText(null, a.summary, happened, said) + noWayBack, text, now)
      else if (noWayBack) await tellPerson(q, job, `${newsText(null, a.summary, happened, said)}${noWayBack}`, now)
      return answerOf({ ...a, status, reason, result: a.told ? a.result : happened === 'no' ? null : { note: text }, clearedAt: now })
    })
  }

  /** To the coworker that did it, if it still works, and else to the one that leads. The person reads it in the talk either way. */
  private async news(q: Query, job: JobRow, a: ActionRow, state: 'done' | 'failed', forPerson: string, forCoworker: string, now: Date): Promise<void> {
    const [root] = await q<{ id: string }>(`${JOB_FAMILY} SELECT "id" FROM root`, job.organizationId, job.id)
    const live = !ENDED.includes(job.status)
    const add = (jobId: string, text: string, step: string | null): Promise<unknown> => q(
      `INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt","news") VALUES ($1,$2,$3,'news',$4,NULL,$5::timestamptz,$6::jsonb)`,
      randomUUID(), job.organizationId, jobId, text, now.toISOString(), JSON.stringify({ step, state }))
    if (live || !root || root.id === job.id) await add(job.id, forCoworker, a.requestKey)
    if (root && root.id !== job.id) await add(root.id, forPerson, null)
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

/** The PC is still busy with this step and was heard of lately, or has told the end and it is not taken up yet. */
const STILL_AT_IT = `EXISTS (SELECT 1 FROM "CoworkerCommand" c WHERE c."organizationId" = $1 AND c."actionId" = "CoworkerAction"."id" AND c."goingAt" IS NOT NULL AND (c."status" <> 'going' OR c."heardAt" > $4::timestamptz))`

/** Questions to the person stay open longer than a yes: nothing gets old by waiting for an answer. */
const QUESTION_TTL_MS = 3 * 24 * 60 * 60 * 1000

/** A helper's question to the coworker that leads: after this it goes on with its own guess. */
const LEAD_ANSWER_MS = 10 * 60 * 1000
const MOST_QUESTIONS = 2
const NO_ANSWER = { answer: null }
const askedTheLead = async (q: Query, job: JobRow): Promise<number> =>
  Number((await q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'team' AND "action" = 'question'`, job.organizationId, job.id))[0]!.n)

/** Before every other rule: what a job that runs by itself may do at most, its helpers too, and that nobody is there to answer it. */
async function nobodyWatches(q: Query, job: JobRow, req: GateRequest, def: ActionDef<unknown>): Promise<PolicyDecision | null> {
  const [top] = job.parentJobId ? await q<Pick<JobRow, 'mode' | 'scheduleId' | 'standing'>>(`${JOB_FAMILY} SELECT "mode","scheduleId","standing" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" IN (SELECT "id" FROM root)`, job.organizationId, job.id) : [job]
  const name = `${req.tool}.${req.action}`
  const why = heldBack(top?.mode ?? null, def.risk, name, isTrying(top?.standing)) ?? ((top?.scheduleId || top?.mode) && ASKS.includes(name) ? 'nobody-there' as const : null)
  return why ? { kind: 'refuse', why } : null
}

/** A question always goes to the person. While they wait to see the plan, only reading runs until they agree to it. */
async function planOrQuestion(q: Query, job: JobRow, req: GateRequest, def: ActionDef<unknown>, args: unknown): Promise<PolicyDecision | null> {
  const ask = (why: 'question' | 'plan'): PolicyDecision => ({ kind: 'ask', why, needsStepUp: false, seniorUserId: null })
  if (def.leadAnswers && !job.parentJobId) return { kind: 'refuse', why: 'only-for-helpers' }
  if (def.waitsForAnswer) return ask('question')
  if (job.planFirst === 'asked') return def.planFirst === 'the-plan' ? ask('plan') : def.risk === 'R' || def.planFirst === 'open' ? null : { kind: 'refuse', why: 'plan-first' }
  // The coworker itself wants the person to see the plan. From here on nothing else runs, also not what it asked for beside it.
  if (job.planFirst === null && def.planFirst === 'the-plan' && isRecord(args) && args.askFirst === true && !job.parentJobId && !job.scheduleId && !job.mode) {
    await q(`UPDATE "CoworkerJob" SET "planFirst" = 'asked', "ownPlan" = true WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id)
    return ask('plan')
  }
  if (job.planFirst !== 'agreed' || def.planFirst !== 'the-plan' || !def.newSince) return null
  const [last] = await q<{ args: unknown }>(`SELECT "args" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = $3 AND "action" = $4 AND "status" = 'done' ORDER BY "finishedAt" DESC LIMIT 1`, job.organizationId, job.id, req.tool, req.action)
  return last && !def.newSince(last.args, args) ? null : ask('plan')
}

const POINTER = /\{\{\s*step\s*:\s*(t\d{1,4}[ch]\d{1,2})\s*\}\}/g
/** Every text inside the details, however deep. */
const eachText = (v: unknown, change: (t: string) => string): unknown => (typeof v === 'string' ? change(v) : Array.isArray(v) ? v.map((x) => eachText(x, change)) : isRecord(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, eachText(x, change)])) : v)
/**
 * `{{step:t3c0}}` stands for the whole text of that step, so a model need not write a long text twice. It is put in here,
 * before the check, the fingerprint and the card: the person sees and agrees to the real text.
 */
async function fillIn(db: CoworkerDb, c: TicketClaims, args: unknown): Promise<{ args: unknown; missing: string | null }> {
  const wanted = new Set<string>()
  eachText(args, (t) => { for (const m of t.matchAll(POINTER)) wanted.add(m[1]!); return t })
  if (wanted.size === 0) return { args, missing: null }
  const rows = await db.tx((q) => q<{ requestKey: string; result: unknown }>(
    `SELECT a."requestKey", a."result" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
     WHERE a."organizationId" = $1 AND a."jobId" = $2 AND j."userId" = $3 AND a."requestKey" = ANY($4::text[]) AND a."status" = 'done'`, c.orgId, c.jobId, c.userId, [...wanted]))
  const texts = new Map(rows.map((r) => [r.requestKey, plainText(r.result)]))
  const missing = [...wanted].find((w) => !texts.has(w)) ?? null
  return missing ? { args, missing } : { args: eachText(args, (t) => t.replace(POINTER, (_m, step: string) => texts.get(step)!)), missing: null }
}

/** The one long text of a result when it has one (a page, a file, a helper's answer), else the result as it is shown. */
function plainText(result: unknown): string {
  if (typeof result === 'string') return result
  if (isRecord(result)) for (const field of ['answer', 'text']) if (typeof result[field] === 'string') return result[field]
  return readable(result)
}

/** Waits, but not for someone who has pressed Stop. */
const pause = (ms: number, stop?: AbortSignal): Promise<void> => new Promise((done) => {
  if (stop?.aborted) return done()
  const timer = setTimeout(end, ms)
  function end(): void { clearTimeout(timer); stop?.removeEventListener('abort', end); done() }
  stop?.addEventListener('abort', end, { once: true })
})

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

function refusal(actionId: string | null, why: string, message: string): GateAnswer & { status: 'refused' } {
  return { status: 'refused', actionId, why, message }
}

function shortIssues(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): string {
  return `Check: ${issues.slice(0, 5).map((i) => `${i.path.map(String).join('.') || 'details'} (${i.message})`).join('; ')}`.slice(0, 400)
}

const saidOf = (r: unknown): { said?: string } => (r !== null && typeof r === 'object' && typeof (r as { said?: unknown }).said === 'string' ? { said: (r as { said: string }).said } : {})

/** The answer as it stands in the coworker's talk. Of a card that was set aside the reason of now is never told here: it changes when the person answers. */
const inTalk = (a: ActionRow): GateAnswer => (a.asideAt ? { status: 'waiting', actionId: a.id, why: 'needs-a-yes', aside: true } : answerOf(a))

function answerOf(a: Pick<ActionRow, 'id' | 'status' | 'reason' | 'result' | 'words' | 'createdAt' | 'finishedAt' | 'fitWhy' | 'edited' | 'args'> & { cover?: Cover | null; told?: boolean; clearedAt?: Date | null; stepsLeft?: number | null }): GateAnswer {
  // What the coworker was told once stays so in its talk.
  if (a.told && a.clearedAt) return answerOf({ ...a, status: 'unsure', clearedAt: null })
  const why = a.reason ?? a.status
  const ended = a.finishedAt ?? a.createdAt
  const at = { ...(ended ? { at: ended.toISOString() } : {}), ...(typeof a.stepsLeft === 'number' ? { left: a.stepsLeft } : {}) }
  switch (a.status) {
    case 'done':
      return { status: 'done', actionId: a.id, result: a.result, ...(a.cover ? { cover: a.cover } : {}), ...(a.edited?.length ? { changed: Object.fromEntries(a.edited.map((k) => [k, (a.args as Record<string, unknown>)[k]])) } : {}), ...at }
    case 'waiting':
    case 'approved':
    case 'running':
      return { status: 'waiting', actionId: a.id, why }
    case 'failed':
      return { status: 'failed', actionId: a.id, why, ...saidOf(a.result), ...at }
    case 'unsure':
      return { status: 'unsure', actionId: a.id, ...saidOf(a.result), ...at }
    case 'refused':
      return { ...refusal(a.id, why, why === 'does-not-fit' ? `Forge checked this against what the person wrote, and it does not fit: ${a.fitWhy || 'no reason given'} Nothing was done. Do what they asked, or ask them.` : why in REFUSALS ? `Never allowed: ${REFUSALS[why as RefusalId]}.` : 'Not allowed.'), ...at }
    // Not "job-…": the person may have gone on with the job since, and then the coworker must simply hear of it.
    case 'cancelled':
      return { ...refusal(a.id, a.reason === 'job-stopped' ? 'person-stopped' : why, 'The person stopped this step. Nothing was done.'), ...at }
    default:
      return { ...refusal(a.id, why, `The person's answer: ${a.status}. Nothing was done.`), ...(a.words ? { words: a.words } : {}), ...at }
  }
}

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
  summary: string; status: string; reason: string; needsStepUp: boolean; seniorUserId: string | null; expiresAt: Date | null; now: Date; looked: Looked | null; notes: CardNote[]; nowhere: readonly string[]
  asked: string | null; sameAs: string; toWhom: readonly string[]; stepsLeft: number; finishedAt: Date | null
}

async function insertAction(q: Query, a: NewAction): Promise<ActionRow> {
  const [row] = await q<ActionRow>(
    `INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","reason","needsStepUp","seniorUserId","expiresAt","createdAt","startedAt","fit","fitWhy","nowhere","asked","sameAs","toWhom","stepsLeft","notes","finishedAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13::boolean,$14,$15::timestamptz,$16::timestamptz,$17::timestamptz,$18,$19,$20::text[],$21,$22,$23::text[],$24::int,$25::jsonb,$26::timestamptz) RETURNING *`,
    randomUUID(), a.orgId, a.jobId, a.requestKey, a.tool, a.action, a.risk, JSON.stringify(a.args), a.hash, cutText(a.summary, 2000), a.status, a.reason,
    a.needsStepUp, a.seniorUserId, a.expiresAt?.toISOString() ?? null, a.now.toISOString(), a.status === 'running' ? a.now.toISOString() : null, a.looked?.fit ?? null, a.looked?.why ?? null, a.nowhere, a.asked, a.sameAs, a.toWhom, a.stepsLeft, a.notes.length > 0 ? JSON.stringify(a.notes) : null, a.finishedAt?.toISOString() ?? null,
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

/**
 * The person said no to exactly this, and has written nothing since. The same card a second time is how people end up
 * pressing yes, so code keeps it away, whatever the model tries. A new message from them opens the way again, and so does
 * a no with words ("first put the date in the file") once something was made or changed after it: then it is asked again,
 * marked as a repeat.
 */
async function noHolds(q: Query, job: JobRow, tool: string, action: string, args: unknown, sameAs: string, form: string | null): Promise<PolicyDecision | null> {
  const [no] = await q<{ reason: string | null }>(
    `${JOB_FAMILY} SELECT a."reason" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM family) AND ((a."tool" = $3 AND a."action" = $4 AND (a."sameAs" = $6 OR a."args" = $5::jsonb)) OR $7::text = ANY(a."toWhom"))
       AND a."status" = 'rejected' AND a."undoes" IS NULL AND NOT EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" IN (SELECT "id" FROM family) AND m."role" = 'person' AND m."createdAt" > a."finishedAt")
       AND NOT (a."words" IS NOT NULL AND EXISTS (SELECT 1 FROM "CoworkerAction" b WHERE b."organizationId" = $1 AND b."jobId" IN (SELECT "id" FROM family) AND b."status" = 'done' AND b."risk" <> 'R' AND b."tool" NOT IN ('plan','team','person') AND b."finishedAt" > a."finishedAt")) ORDER BY a."finishedAt" DESC LIMIT 1`,
    job.organizationId, job.id, tool, action, JSON.stringify(args), sameAs, form,
  )
  return no ? { kind: 'refuse', why: no.reason === 'done-by-person' ? 'done-by-person' : 'said-no' } : null
}

const hostOf = (address: string | null | undefined): string | null => { try { return new URL(address ?? '').host.replace(/^www\./, '') } catch { return null } }
/**
 * A look at the web that needs a yes, after a no: reading, searching and asking about the same page are one wish to the
 * person. After a no the same site is not asked for again, and after two no's no look at all, until they write again.
 */
async function noMoreLooks(q: Query, job: JobRow, args: unknown): Promise<PolicyDecision | null> {
  const nos = await q<{ address: string | null }>(
    `${JOB_FAMILY} SELECT a."args"->>'address' AS "address" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM family) AND a."tool" = 'web' AND a."risk" = 'R' AND a."status" = 'rejected'
       AND NOT EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" IN (SELECT "id" FROM family) AND m."role" = 'person' AND m."createdAt" > a."finishedAt")`, job.organizationId, job.id)
  const host = hostOf((args as { address?: string } | null)?.address)
  return nos.length >= 2 || (host !== null && nos.some((n) => hostOf(n.address) === host)) ? { kind: 'refuse', why: 'no-web-now' } : null
}

/**
 * Exactly this was sent already in this job or by one of its helpers, and it worked. A coworker that lost sight of that
 * asks again, and a person who trusts it says yes a second time. Once they write something new, or took it back, it is asked.
 */
async function onceDone(q: Query, job: JobRow, tool: string, action: string, args: unknown, sameAs: string, form: string | null): Promise<PolicyDecision | null> {
  const [had] = await q(
    `${JOB_FAMILY} SELECT 1 AS x FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM family) AND ((a."tool" = $3 AND a."action" = $4 AND (a."sameAs" = $6 OR a."args" = $5::jsonb)) OR $7::text = ANY(a."toWhom"))
       AND a."status" = 'done' AND a."undoes" IS NULL
       AND NOT EXISTS (SELECT 1 FROM "CoworkerAction" u WHERE u."organizationId" = $1 AND u."undoes" = a."id" AND u."status" = 'done')
       AND NOT EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" IN (SELECT "id" FROM family) AND m."role" = 'person' AND m."createdAt" > a."finishedAt") LIMIT 1`,
    job.organizationId, job.id, tool, action, JSON.stringify(args), sameAs, form,
  )
  return had ? { kind: 'refuse', why: 'done-already' } : null
}

/** Exactly this waits for the person already, beside the work: a second card for it would only confuse them. */
async function waitsAlready(q: Query, job: JobRow, tool: string, action: string, args: unknown, sameAs: string): Promise<PolicyDecision | null> {
  const [had] = await q(
    `SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = $3 AND "action" = $4 AND ("sameAs" = $6 OR "args" = $5::jsonb) AND "status" IN ('waiting','approved','running') AND "asideAt" IS NOT NULL AND "undoes" IS NULL LIMIT 1`,
    job.organizationId, job.id, tool, action, JSON.stringify(args), sameAs)
  return had ? { kind: 'refuse', why: 'waits-already' } : null
}

/** The person wrote after the first card was made, and now there is a new one to the same people: the old one goes, so only one can get a yes. */
async function instead(q: Query, job: JobRow, made: ActionRow, toWhom: readonly string[], now: Date): Promise<void> {
  if (toWhom.length === 0) return
  const old = await q<{ id: string }>(
    `SELECT a."id" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" = $2 AND a."tool" = $3 AND a."action" = $4 AND a."id" <> $5 AND a."toWhom" && $6::text[] AND a."status" = 'waiting' AND a."asideAt" IS NOT NULL AND a."undoes" IS NULL
       AND EXISTS (SELECT 1 FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND m."jobId" = $2 AND m."role" = 'person' AND m."createdAt" >= a."createdAt")`,
    job.organizationId, job.id, made.tool, made.action, made.id, [...toWhom])
  for (const o of old) await closeAside(q, { orgId: job.organizationId, jobId: job.id, id: o.id, by: job.coworkerId, why: 'replaced' }, now)
}

/** How often this very step was begun and never came back. */
const MOST_CUT_OFF = 3
const cutOffBefore = async (q: Query, a: Pick<ActionRow, 'organizationId' | 'jobId' | 'requestKey'>): Promise<number> => (await q(
  `SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "reason" = 'interrupted' AND left("requestKey", length($3) + 1) = $3 || '#'`, a.organizationId, a.jobId, a.requestKey)).length

/** Same tool, action and details anywhere in this job or its helpers, also when the card ran out, unless it certainly did not happen. */
async function askedBefore(q: Query, job: JobRow, tool: string, action: string, args: unknown, sameAs: string, movesOn: readonly string[]): Promise<boolean> {
  const rows = await q(
    `${JOB_FAMILY} SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM family) AND "tool" = $3 AND "action" = $4 AND ("sameAs" = $6 OR "args" = $5::jsonb)
       AND "undoes" IS NULL AND "status" IN ('waiting','approved','running','done','unsure','rejected','expired')
       AND NOT ("status" = 'done' AND EXISTS (SELECT 1 FROM unnest($7::text[]) f WHERE "args"->f IS DISTINCT FROM $5::jsonb->f)) LIMIT 1`,
    job.organizationId, job.id, tool, action, JSON.stringify(args), sameAs, movesOn.map((f) => f.split('[]')[0]),
  )
  return rows.length > 0
}

/** Something was already sent to one of these people in this job, may have been, or the person said no to it: the card says so. */
async function wroteBefore(q: Query, job: JobRow, tool: string, action: string, toWhom: readonly string[], isForm: boolean): Promise<boolean> {
  return (await q(
    `${JOB_FAMILY} SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM family) AND (("tool" = $3 AND "action" = $4) OR ($6::boolean AND ("tool","action") IN (('forms','submit'),('site','send')))) AND "toWhom" && $5::text[]
       AND "status" IN ('waiting','approved','running','done','unsure','rejected') LIMIT 1`,
    job.organizationId, job.id, tool, action, [...toWhom], isForm,
  )).length > 0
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

/** So few that even their order or choice of words cannot carry much out. */
const OWN_WORD_SEARCHES = 3
/** Everything that leaves is a search of only words the person typed, and this job with its helpers has not done many of those. */
async function onlyOwnWords(q: Query, job: JobRow, out: readonly OutgoingValue[]): Promise<boolean> {
  if (out.length === 0 || out.length > OWN_WORD_SEARCHES) return false
  for (const o of out) {
    const words = o.kind === 'search-words' ? asTypedWords(o.value) : null
    if (words === null || (await countUnknown(q, job, words)) > 0) return false
  }
  const [used] = await q<{ n: number }>(`${JOB_FAMILY} SELECT count(*)::int AS n FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM family) AND "reason" = 'own-words'`, job.organizationId, job.id)
  return used!.n < OWN_WORD_SEARCHES
}

export async function rememberKnown(q: Query, orgId: string, jobId: string, values: readonly string[]): Promise<void> {
  if (values.length === 0) return
  const hashes = [...new Set(values.slice(0, 1000).map(knownHash))]
  await q(
    `INSERT INTO "CoworkerKnownValue" ("organizationId","jobId","valueHash") SELECT $1, $2, h FROM unnest($3::text[]) AS h ON CONFLICT DO NOTHING`,
    orgId, jobId, hashes,
  )
}
