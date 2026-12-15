/**
 * Eval traffic (plan 03 I-10, ST0.08.02; RT2-07, RT3-13, RT3-19).
 *
 * The H-MON runner sends MON-PROD questions through the real production
 * routes, signed:
 *
 *   X-Forge-Eval-Run    run id
 *   X-Forge-Eval-Ts     unix seconds
 *   X-Forge-Eval-Nonce  random, single use
 *   X-Forge-Eval-Sig    hex HMAC-SHA256(EVAL_SIGNING_KEY, run_id|timestamp|sha256(body)|nonce)
 *
 * A request is eval traffic only if the signature verifies (constant time),
 * the timestamp is within 5 minutes, the nonce was never seen (claimed
 * atomically) and the session is the eval account. It FAILS CLOSED: a request
 * from the eval account without a valid signature, and any request carrying
 * eval headers that fail a check, is rejected with 401 and an audit row; it is
 * never served or stored as a normal request.
 *
 * Accepted eval requests are logged with the question hashed and encrypted to
 * the owner's age key (never in plain text), no answer or passage text, the
 * answer shelf and response caches bypassed, and are excluded by account id
 * from usage stats, feedback queues and BY-REAL sampling.
 *
 * Settings (all server-side secrets/config, none has a default):
 *   EVAL_ACCOUNT_USER_ID          the eval account's user id (OWN-19)
 *   EVAL_SIGNING_KEY              current key (rotated per phase)
 *   EVAL_SIGNING_KEY_PREVIOUS     the key before it, accepted until ...
 *   EVAL_SIGNING_KEY_PREVIOUS_UNTIL  ISO time, at most 24 h after rotation
 *   EVAL_SIGNING_KEY_ROTATED_AT   ISO time of the rotation (required for the old
 *                                 key; the old key is never accepted after
 *                                 ROTATED_AT + 24 h, nor when it is in the future)
 *   EVAL_OWNER_AGE_RECIPIENT      owner's age public key (age1...)
 *   EVAL_NAS_ALLOWED_PATHS        JSON list of NAS document paths the eval account may read (PROBE-24 + MON-PROD)
 * With none of them set, no request can be eval traffic, and a request with
 * eval headers is rejected (there is nothing it could be verified against).
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import { ageEncrypt } from './age'

export const EVAL_HEADERS = {
  run: 'x-forge-eval-run',
  ts: 'x-forge-eval-ts',
  nonce: 'x-forge-eval-nonce',
  sig: 'x-forge-eval-sig',
} as const

/** Signatures older or newer than this are refused. */
export const MAX_SKEW_MS = 5 * 60_000
/** Nonces are remembered at least this long (twice the skew window). */
export const NONCE_TTL_MS = 10 * 60_000
/** The previous key is never accepted for longer than this after rotation. */
export const MAX_ROTATION_OVERLAP_MS = 24 * 60 * 60_000

export type RejectReason =
  | 'not-configured' | 'missing-signature' | 'partial-headers' | 'bad-format' | 'bad-signature'
  | 'expired' | 'replayed' | 'not-eval-account' | 'no-owner-key' | 'route-not-enabled' | 'nonce-store-down'

export interface EvalConfig {
  accountUserId: string | null
  keys: Array<{ key: string; until: number | null }>
  ownerRecipient: string | null
  nasAllowedPaths: Set<string> | null
}

export function evalConfigFromEnv(env: Record<string, string | undefined> = process.env, now = Date.now()): EvalConfig {
  const keys: EvalConfig['keys'] = []
  const current = env.EVAL_SIGNING_KEY?.trim()
  if (current) keys.push({ key: current, until: null })
  const previous = env.EVAL_SIGNING_KEY_PREVIOUS?.trim()
  const untilRaw = Date.parse(env.EVAL_SIGNING_KEY_PREVIOUS_UNTIL ?? '')
  const rotatedAt = Date.parse(env.EVAL_SIGNING_KEY_ROTATED_AT ?? '')
  // RT-B-04: the old key needs an end AND a rotation time. The end is capped at
  // a FIXED point, rotation + 24 h. (This config is rebuilt on every request, so
  // a cap based on "now" would slide forward forever.) A rotation time in the
  // future is refused, so it cannot be used to push the cap out.
  if (previous && Number.isFinite(untilRaw) && Number.isFinite(rotatedAt) && rotatedAt <= now) {
    keys.push({ key: previous, until: Math.min(untilRaw, rotatedAt + MAX_ROTATION_OVERLAP_MS) })
  }
  let nasAllowedPaths: Set<string> | null = null
  try {
    const list = JSON.parse(env.EVAL_NAS_ALLOWED_PATHS ?? 'null') as unknown
    if (Array.isArray(list)) nasAllowedPaths = new Set(list.filter((p): p is string => typeof p === 'string'))
  } catch { /* unset or malformed: no NAS document is allowed */ }
  return {
    accountUserId: env.EVAL_ACCOUNT_USER_ID?.trim() || null,
    keys,
    ownerRecipient: env.EVAL_OWNER_AGE_RECIPIENT?.trim() || null,
    nasAllowedPaths,
  }
}

/** Single-use nonces. claim() is atomic: true the first time only. */
export interface NonceStore {
  claim(nonce: string, now: number): Promise<boolean>
}

export interface EvalRequestInput {
  headers: { get(name: string): string | null }
  /** The raw request body, exactly as received. */
  body: string
  /** The verified session's user id. */
  userId: string
}

export type EvalDecision =
  | { kind: 'normal' }
  | { kind: 'eval'; runId: string; accountId: string }
  | { kind: 'rejected'; reason: RejectReason; runId: string | null }

export const sha256Hex = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

/** The signature the runner sends (also used by the runner and the tests). */
export function signEvalRequest(key: string, runId: string, timestamp: string, body: string, nonce: string): string {
  return createHmac('sha256', key).update(`${runId}|${timestamp}|${sha256Hex(body)}|${nonce}`).digest('hex')
}

const SAFE = /^[A-Za-z0-9._:-]{1,128}$/
const HEX64 = /^[0-9a-f]{64}$/

/** Decide whether a request is eval traffic, normal traffic, or must be rejected. */
export async function verifyEvalRequest(input: EvalRequestInput, cfg: EvalConfig, nonces: NonceStore, now = Date.now()): Promise<EvalDecision> {
  const h = (n: string) => input.headers.get(n)?.trim() || null
  const runId = h(EVAL_HEADERS.run), ts = h(EVAL_HEADERS.ts), nonce = h(EVAL_HEADERS.nonce), sig = h(EVAL_HEADERS.sig)
  const present = [runId, ts, nonce, sig].filter(Boolean).length
  const isEvalAccount = !!cfg.accountUserId && input.userId === cfg.accountUserId
  const safeRun = runId && SAFE.test(runId) ? runId : null
  const reject = (reason: RejectReason): EvalDecision => ({ kind: 'rejected', reason, runId: safeRun })

  if (present === 0) return isEvalAccount ? reject('missing-signature') : { kind: 'normal' }
  if (present < 4) return reject('partial-headers')
  if (!cfg.keys.length || !cfg.accountUserId) return reject('not-configured')
  if (!safeRun || !SAFE.test(nonce!) || !/^\d{1,12}$/.test(ts!) || !HEX64.test(sig!.toLowerCase())) return reject('bad-format')

  const given = Buffer.from(sig!.toLowerCase(), 'hex')
  const valid = cfg.keys.some(({ key, until }) => {
    if (until !== null && now > until) return false
    const want = Buffer.from(signEvalRequest(key, runId!, ts!, input.body, nonce!), 'hex')
    return want.length === given.length && timingSafeEqual(want, given)
  })
  if (!valid) return reject('bad-signature')
  if (Math.abs(now - Number(ts) * 1000) > MAX_SKEW_MS) return reject('expired')
  if (!isEvalAccount) return reject('not-eval-account')
  if (!cfg.ownerRecipient) return reject('no-owner-key')
  let fresh: boolean
  try {
    fresh = await nonces.claim(nonce!, now)
  } catch {
    return reject('nonce-store-down')
  }
  if (!fresh) return reject('replayed')
  return { kind: 'eval', runId: safeRun, accountId: input.userId }
}

/** What an eval row stores instead of the question: its hash and its age ciphertext. */
export interface EvalLogFields {
  isEval: true
  evalRunId: string
  questionSha256: string
  questionEnc: Buffer
}

export function evalLogFields(question: string, runId: string, ownerRecipient: string): EvalLogFields {
  return { isEval: true, evalRunId: runId, questionSha256: sha256Hex(question), questionEnc: ageEncrypt(question, ownerRecipient) }
}

/** NAS documents an eval answer used that are outside the eval account's list (RT3-19). */
export function nasOutsideScope(paths: string[], cfg: EvalConfig): string[] {
  return paths.filter((p) => !cfg.nasAllowedPaths?.has(p))
}

/** Prisma filter: real (non-eval) query-log rows, for stats, feedback queues and sampling. */
export function realQueryLogWhere(cfg: Pick<EvalConfig, 'accountUserId'> = evalConfigFromEnv()) {
  return {
    isEval: false,
    ...(cfg.accountUserId ? { NOT: { userId: cfg.accountUserId } } : {}),
  }
}

/** In-process nonce store (tests, and a single process without a database). */
export function memoryNonceStore(): NonceStore & { size(): number } {
  const seen = new Map<string, number>()
  return {
    async claim(nonce, now) {
      for (const [n, at] of seen) if (now - at > NONCE_TTL_MS) seen.delete(n)
      if (seen.has(nonce)) return false
      seen.set(nonce, now)
      return true
    },
    size: () => seen.size,
  }
}
