/**
 * Eval-traffic gate for the answer routes (plan 03 I-10, ST0.08.02): runs
 * verifyEvalRequest with the database nonce store, writes the security-audit
 * row (EvalAudit) for every rejected and every accepted eval request, and
 * returns either a 401 to send or the request's eval context (null for normal
 * traffic). Routes call it AFTER their normal rate limit, so eval requests are
 * limited exactly like a user's.
 */
import type { PrismaClient } from '@prisma/client'

import { prisma } from '@/lib/db'

import { evalConfigFromEnv, evalLogFields, nasOutsideScope, NONCE_TTL_MS, sha256Hex, verifyEvalRequest, type EvalConfig, type EvalLogFields, type NonceStore, type RejectReason } from './verify'

export type EvalRoute = 'bylaws_tab' | 'chat_docs'

export interface EvalAuditRow {
  accountId: string | null
  route: EvalRoute
  requestBytes: number
  responseBytes: number | null
  outcome: 'accepted' | 'rejected' | 'scope_alert'
  reason: string | null
  answerSha256: string | null
  runId: string | null
  docIds: string[] | null
}

export interface EvalAuditStore {
  write(row: EvalAuditRow): Promise<void>
}

export interface EvalContext {
  runId: string
  accountId: string
  /** The query-log fields that replace the question (hash + age ciphertext). */
  logFields(question: string): EvalLogFields
  /** NAS documents outside the eval account's list (RT3-19); any is an alert. */
  outsideScope(paths: string[]): string[]
  /** The accepted request's audit row, once the response is complete. */
  finish(out: { responseBytes: number; answerText: string; docIds: string[]; alert?: string | null }): Promise<void>
}

/** Atomic nonce claim in EvalNonce; rows older than the TTL are pruned now and then. */
/** The app's client, or a plain one (integration tests). */
const appDb = () => prisma as unknown as PrismaClient

export function prismaNonceStore(db: PrismaClient = appDb()): NonceStore {
  let claims = 0
  return {
    async claim(nonce, now) {
      if (++claims % 50 === 1) {
        await db.$executeRawUnsafe(`DELETE FROM "EvalNonce" WHERE "seenAt" < $1`, new Date(now - NONCE_TTL_MS)).catch(() => {})
      }
      const rows = await db.$queryRawUnsafe<Array<{ nonce: string }>>(
        `INSERT INTO "EvalNonce" ("nonce", "seenAt") VALUES ($1, $2) ON CONFLICT ("nonce") DO NOTHING RETURNING "nonce"`,
        nonce, new Date(now),
      )
      return rows.length === 1
    },
  }
}

export function prismaAuditStore(db: PrismaClient = appDb()): EvalAuditStore {
  return {
    async write(row) {
      await db.evalAudit.create({ data: { ...row, docIds: row.docIds ?? undefined } })
    },
  }
}

export interface GateDeps {
  config?: EvalConfig
  nonces?: NonceStore
  audit?: EvalAuditStore
  now?: number
  /** Routes on which verified eval traffic is served (others reject it, fail closed). */
  servedRoutes?: EvalRoute[]
}

/** Routes whose eval rows are fully hash-only today. chat_docs stores the turn in AssistantMessage: not yet. */
const SERVED_ROUTES: EvalRoute[] = ['bylaws_tab']

async function audit(store: EvalAuditStore, row: EvalAuditRow): Promise<void> {
  try {
    await store.write(row)
  } catch (e) {
    console.error('[eval-traffic] audit row not written:', e instanceof Error ? e.message.slice(0, 160) : e)
  }
}

function unauthorized(reason: RejectReason): Response {
  // The reason is not told to the caller: the runner reads it from the audit.
  return new Response(JSON.stringify({ success: false, data: null, error: 'Eval request rejected' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json', 'X-Forge-Eval-Rejected': reason === 'missing-signature' ? 'unsigned' : 'invalid' },
  })
}

export async function gateEvalTraffic(
  req: { headers: { get(name: string): string | null }; body: string; userId: string; route: EvalRoute },
  deps: GateDeps = {},
): Promise<{ response: Response } | { eval: EvalContext | null }> {
  const cfg = deps.config ?? evalConfigFromEnv()
  const store = deps.audit ?? prismaAuditStore()
  const now = deps.now ?? Date.now()
  const requestBytes = Buffer.byteLength(req.body, 'utf8')
  const decision = await verifyEvalRequest(req, cfg, deps.nonces ?? prismaNonceStore(), now)
  if (decision.kind === 'normal') return { eval: null }
  const base = { accountId: req.userId, route: req.route, requestBytes, responseBytes: null, answerSha256: null, docIds: null }
  if (decision.kind === 'rejected' || !(deps.servedRoutes ?? SERVED_ROUTES).includes(req.route)) {
    const reason: RejectReason = decision.kind === 'rejected' ? decision.reason : 'route-not-enabled'
    await audit(store, { ...base, outcome: 'rejected', reason, runId: decision.runId })
    console.warn(`[eval-traffic] rejected (${reason}) on ${req.route}`)
    return { response: unauthorized(reason) }
  }
  const { runId, accountId } = decision
  const recipient = cfg.ownerRecipient!
  return {
    eval: {
      runId,
      accountId,
      logFields: (question) => evalLogFields(question, runId, recipient),
      outsideScope: (paths) => nasOutsideScope(paths, cfg),
      finish: async ({ responseBytes, answerText, docIds, alert }) => {
        if (alert) console.error(`[eval-traffic] ALERT run ${runId}: ${alert}`)
        await audit(store, {
          ...base, runId, responseBytes, docIds,
          outcome: alert ? 'scope_alert' : 'accepted', reason: alert ?? null,
          answerSha256: answerText ? sha256Hex(answerText) : null,
        })
      },
    },
  }
}
