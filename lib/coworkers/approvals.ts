/**
 * A person's yes or no. Called only by Forge's own signed-in routes, never by the engine. A yes is tied to the
 * exact stored content, needs a fingerprint, face or PIN for sends and deletes, and works once.
 */
import { randomBytes, randomUUID } from 'node:crypto'

import { canonicalJson, sha256Hex } from './canonical'
import type { CoworkerDb, Query } from './db'
import { lockAction, lockJob, rememberKnown, setStatus, type ActionRow, type JobRow } from './gate'
import { labelOfTyped, labelRank } from './labels'
import { answerFor, type Answered } from './tools-person'
import { knownFrom } from './typed-known'
import { appendRecord } from './record'

export interface ShownAction {
  id: string
  /** The fingerprint of what the person's screen showed. */
  hash: string
}

export interface StepUpAnswer {
  stepUpId: string
  /** The device's signed answer to the challenge. */
  assertion: unknown
}

/** Checks a device answer (WebAuthn). Must return false, not throw, for a wrong one. */
export type VerifyAssertion = (user: { orgId: string; userId: string }, challenge: string, assertion: unknown) => Promise<boolean>

export interface ApprovalConfig {
  db: CoworkerDb
  verifyAssertion: VerifyAssertion
  now?: () => number
}

export type ApprovalFailure =
  | 'nothing-chosen' | 'too-many' | 'not-found' | 'different-jobs' | 'not-your-decision' | 'already-answered' | 'expired'
  | 'answer-missing' | 'content-changed' | 'job-not-active' | 'check-needed' | 'check-failed' | 'not-known-yet'
export type ApprovalResult = { ok: true; approved: string[] } | { ok: false; why: ApprovalFailure }

const STEP_UP_TTL_MS = 2 * 60 * 1000
const MAX_PER_CARD = 20
const MAX_WORDS = 2000
const ACTIVE = ['queued', 'planning', 'working', 'waiting']

export function actionSetHash(shown: readonly ShownAction[]): string {
  const items = shown.map((s) => ({ id: s.id, hash: s.hash })).sort((a, b) => (a.id < b.id ? -1 : 1))
  return sha256Hex(canonicalJson({ v: 1, items }))
}

export class Approvals {
  private readonly now: () => number

  constructor(private readonly cfg: ApprovalConfig) {
    this.now = cfg.now ?? Date.now
  }

  /** Starts a fingerprint, face or PIN check for exactly these items. */
  async beginStepUp(orgId: string, userId: string, shown: readonly ShownAction[]): Promise<{ stepUpId: string; challenge: string }> {
    const stepUpId = randomUUID()
    const challenge = randomBytes(32).toString('base64url')
    await this.cfg.db.tx((q) =>
      q(
        `INSERT INTO "CoworkerStepUp" ("id","organizationId","userId","actionSetHash","challenge","expiresAt") VALUES ($1,$2,$3,$4,$5,$6::timestamptz)`,
        stepUpId, orgId, userId, actionSetHash(shown), challenge, new Date(this.now() + STEP_UP_TTL_MS).toISOString(),
      ),
    )
    return { stepUpId, challenge }
  }

  async approve(orgId: string, userId: string, shown: readonly ShownAction[], check?: StepUpAnswer): Promise<ApprovalResult> {
    if (shown.length === 0) return { ok: false, why: 'nothing-chosen' }
    if (shown.length > MAX_PER_CARD) return { ok: false, why: 'too-many' }
    // The check is used up first, in its own transaction: a failed or replayed answer cannot be tried again.
    const checked = check ? await this.useStepUp(orgId, userId, shown, check) : false
    if (check && !checked) return { ok: false, why: 'check-failed' }
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const found = await loadForDecision(q, orgId, shown.map((s) => s.id))
      if (!found.ok) return found
      const { job, actions } = found
      // Taking a change back is allowed after the job has ended.
      if (!ACTIVE.includes(job.status) && !actions.every((a) => a.undoes)) return { ok: false, why: 'job-not-active' }
      for (const a of actions) {
        const why = this.problem(a, job, userId, shown.find((s) => s.id === a.id)?.hash, checked, now)
        if (why) return { ok: false, why }
      }
      for (const a of actions) {
        await q(
          `UPDATE "CoworkerAction" SET "status" = 'approved', "approvedBy" = $3, "approvedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "id" = $2`,
          orgId, a.id, userId, now.toISOString(),
        )
        await appendRecord(q, { orgId, event: 'approved', jobId: job.id, actionId: a.id, actorId: userId, summary: a.summary, contentHash: a.hash }, now)
      }
      return { ok: true, approved: actions.map((a) => a.id) }
    })
  }

  /**
   * `did`: the person did it themselves, so the coworker must neither do it nor call it undone. `words` are the person's own
   * reason. The coworker reads them as an instruction from them, not as outside text. `shownHash`: what the page showed. A no
   * or an answer meant for another card must not land on this one.
   */
  async reject(orgId: string, userId: string, actionId: string, words?: string, did = false, shownHash?: string): Promise<ApprovalResult> {
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const found = await loadForDecision(q, orgId, [actionId])
      if (!found.ok) return found
      const [a] = found.actions
      // What coworkers ask each other is not a card for the person.
      if (!a || a.tool === 'team' || !(mayDecide(a, found.job, userId) || found.job.userId === userId)) return { ok: false, why: 'not-your-decision' }
      if (a.status !== 'waiting') return { ok: false, why: a.status === 'expired' ? 'expired' : 'already-answered' }
      if (shownHash !== undefined && a.hash !== shownHash) return { ok: false, why: 'content-changed' }
      await setStatus(q, a, 'rejected', did ? 'done-by-person' : 'rejected', now)
      const said = words?.trim().slice(0, MAX_WORDS)
      if (said) {
        await q(`UPDATE "CoworkerAction" SET "words" = $3 WHERE "organizationId" = $1 AND "id" = $2`, orgId, a.id, said)
        await typed(q, found.job, said)
      }
      await appendRecord(q, { orgId, event: did ? 'done-by-person' : 'rejected', jobId: a.jobId, actionId: a.id, actorId: userId, summary: said ? `${a.summary} (they wrote: ${said})` : a.summary, contentHash: a.hash }, now)
      return { ok: true, approved: [] }
    })
  }

  /** The person's answer to a question. It is never a yes to anything: nothing runs because of it. */
  async answer(orgId: string, userId: string, actionId: string, answers: readonly Answered[], shownHash?: string): Promise<ApprovalResult> {
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const found = await loadForDecision(q, orgId, [actionId])
      if (!found.ok) return found
      const [a] = found.actions
      if (!a || a.tool !== 'person' || found.job.userId !== userId) return { ok: false, why: 'not-your-decision' }
      if (a.status !== 'waiting') return { ok: false, why: a.status === 'expired' ? 'expired' : 'already-answered' }
      if (shownHash !== undefined && a.hash !== shownHash) return { ok: false, why: 'content-changed' }
      const result = answerFor(a.args, answers)
      if (!result) return { ok: false, why: 'answer-missing' }
      const text = answers.map((x) => (typeof x === 'string' ? x : x.join('; '))).join('\n')
      await setStatus(q, a, 'done', null, now, result)
      await typed(q, found.job, text)
      await appendRecord(q, { orgId, event: 'answered', jobId: a.jobId, actionId: a.id, actorId: userId, summary: text, contentHash: a.hash }, now)
      return { ok: true, approved: [] }
    })
  }

  private problem(a: ActionRow, job: JobRow, userId: string, shownHash: string | undefined, checked: boolean, now: Date): ApprovalFailure | null {
    if (!mayDecide(a, job, userId) || a.tool === 'person' || a.tool === 'team') return 'not-your-decision'
    if (a.status === 'expired' || (a.status === 'waiting' && a.expiresAt !== null && now >= a.expiresAt)) return 'expired'
    if (a.status !== 'waiting') return 'already-answered'
    if (a.hash !== shownHash) return 'content-changed'
    return a.needsStepUp && !checked ? 'check-needed' : null
  }

  /** The same check for something that is not a card, such as lifting a big stop. It counts once, for exactly what was shown. */
  async confirm(orgId: string, userId: string, shown: readonly ShownAction[], check?: StepUpAnswer): Promise<boolean> {
    return check !== undefined && this.useStepUp(orgId, userId, shown, check)
  }

  private async useStepUp(orgId: string, userId: string, shown: readonly ShownAction[], check: StepUpAnswer): Promise<boolean> {
    const [row] = await this.cfg.db.tx((q) =>
      q<{ challenge: string; actionSetHash: string }>(
        `UPDATE "CoworkerStepUp" SET "usedAt" = $4::timestamptz WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3
           AND "usedAt" IS NULL AND "expiresAt" > $4::timestamptz RETURNING "challenge", "actionSetHash"`,
        check.stepUpId, orgId, userId, new Date(this.now()).toISOString(),
      ),
    )
    if (!row || row.actionSetHash !== actionSetHash(shown)) return false
    return this.cfg.verifyAssertion({ orgId, userId }, row.challenge, check.assertion)
  }
}

/** What a person typed counts like what they typed in the job: it may make the job private, and addresses in it are known. */
async function typed(q: Query, job: JobRow, text: string): Promise<void> {
  await q(`UPDATE "CoworkerJob" SET "label" = GREATEST("label", $3::smallint) WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id, labelRank(labelOfTyped(text)))
  await rememberKnown(q, job.organizationId, job.id, knownFrom(text, null))
}

/** The asker decides, unless a senior is named: then only that senior, and never the asker. */
function mayDecide(a: ActionRow, job: JobRow, userId: string): boolean {
  return a.seniorUserId === null ? userId === job.userId : userId === a.seniorUserId && userId !== job.userId
}

async function loadForDecision(
  q: Query, orgId: string, ids: readonly string[],
): Promise<{ ok: true; job: JobRow; actions: ActionRow[] } | { ok: false; why: ApprovalFailure }> {
  const unique = [...new Set(ids)].sort()
  const refs = await q<{ id: string; jobId: string }>(
    `SELECT "id","jobId" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, orgId, unique,
  )
  if (refs.length !== unique.length) return { ok: false, why: 'not-found' }
  const jobIds = [...new Set(refs.map((r) => r.jobId))]
  const job = jobIds.length === 1 ? await lockJob(q, orgId, jobIds[0] as string) : null
  if (!job) return { ok: false, why: 'different-jobs' }
  const actions: ActionRow[] = []
  for (const id of unique) {
    const a = await lockAction(q, orgId, id)
    if (!a) return { ok: false, why: 'not-found' }
    actions.push(a)
  }
  return { ok: true, job, actions }
}
