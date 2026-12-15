/**
 * Per-question search log (gap G3, invariant I-8). Table: RagQueryLog
 * (prisma/manual/2026-12-08-rag-query-log.sql).
 *
 * Fire and forget: logging never blocks or fails an answer. The question is
 * stored with identity numbers masked; passages are stored as references
 * (path, passage number, score), never their text.
 */
import { randomUUID } from 'node:crypto'

import { prisma } from '@/lib/db'
import { maskSensitive } from '@/lib/privacy/sensitive'
import { hasColumns, insertColumns, type SchemaProbeClient, type SchemaWriteClient } from '@/lib/schema-features'

import type { EvalLogFields } from '@/lib/eval-traffic/verify'

import type { RagRetrieval } from './answer'

/** 'clarify': a clarifying question was asked instead of searching (gap D7). */
export type QueryOutcome = 'answered' | 'not_found' | 'unavailable' | 'no_provider' | 'clarify'

export interface QueryLogEntry {
  organizationId: string
  userId?: string | null
  route: 'chat_docs' | 'bylaws_tab'
  source: 'bylaws' | 'nas'
  question: string
  outcome: QueryOutcome
  retrieval?: RagRetrieval | null
  cited?: number
  provider?: string | null
  model?: string | null
  latencyMs?: number
  /** Signed eval traffic (plan 03 I-10): the question is stored only as its hash and age ciphertext. */
  eval?: EvalLogFields | null
}

function versions() {
  return {
    embedder: process.env.HF_EMBEDDING_MODEL ?? null,
    collections: [process.env.QDRANT_BYLAWS_COLLECTION ?? null, process.env.QDRANT_COLLECTION ?? null],
    commit: (process.env.RENDER_GIT_COMMIT ?? '').slice(0, 12) || null,
  }
}

/** The client the log writes with (the app's prisma; a test passes its own). */
export type QueryLogDb = Pick<typeof prisma, 'ragQueryLog'> & SchemaProbeClient & SchemaWriteClient
const appDb = (): QueryLogDb => prisma as unknown as QueryLogDb

/** Eval-traffic columns (prisma/manual/2026-12-15-rag-query-log-eval.sql). Until the owner applies it, eval rows are refused (logged) and normal rows are written as before. */
const EVAL_SQL = '2026-12-15-rag-query-log-eval.sql'
const EVAL_COLUMNS = ['isEval', 'evalRunId', 'questionSha256', 'questionEnc'] as const
const JSON_COLUMNS = { passages: 'jsonb', versions: 'jsonb' }

/**
 * One RagQueryLog row. Before the eval SQL is applied, Prisma create cannot
 * write the table (it sends the isEval default and RETURNs every column), so
 * the v1 columns are inserted directly; eval rows are refused.
 */
async function writeRow(db: QueryLogDb, data: Record<string, unknown>, isEval: boolean): Promise<void> {
  if (await hasColumns('RagQueryLog', EVAL_COLUMNS, db)) {
    await db.ragQueryLog.create({ data: data as never, select: { id: true } })
    return
  }
  if (isEval) throw new Error(`eval row not written: RagQueryLog has no eval columns yet (apply prisma/manual/${EVAL_SQL})`)
  await insertColumns(db, 'RagQueryLog', data, JSON_COLUMNS)
}

let failures = 0
let writes = 0
let lastError: { at: string; message: string } | null = null

/** Logged, never silent (RT-B-01): the first failure, every new message, and every 50th. */
function recordFailure(err: unknown): void {
  failures++
  const message = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)
  const isNew = lastError?.message !== message
  lastError = { at: new Date().toISOString(), message }
  if (isNew || failures % 50 === 1) console.error('[rag-query-log] write failed', failures, message.slice(0, 200))
}

/** Test hook: counters back to zero. */
export function resetQueryLogHealth(): void {
  failures = 0
  writes = 0
  lastError = null
}

/** Write counters since this process started (gap G3): a failing write is visible in /api/health/search, not only as a log warning. */
export function queryLogHealth(): { writes: number; failures: number; lastError: { at: string; message: string } | null } {
  return { writes, failures, lastError }
}

/**
 * Proves the running app can write and read a RagQueryLog row (gap G3), with
 * the same client and table the answer routes use. The row is deleted again.
 */
export async function queryLogSelfTest(organizationId: string, db: QueryLogDb = appDb()): Promise<{ ok: boolean; ms: number; error?: string }> {
  const t0 = Date.now()
  const id = `health-${randomUUID()}`
  try {
    await writeRow(db, { id, organizationId, userId: null, route: 'bylaws_tab', source: 'bylaws', question: '[health check]', outcome: 'not_found', versions: versions() }, false)
    const found = await db.ragQueryLog.count({ where: { id, organizationId } })
    await db.ragQueryLog.deleteMany({ where: { id, organizationId } })
    return found === 1 ? { ok: true, ms: Date.now() - t0 } : { ok: false, ms: Date.now() - t0, error: 'row written but not read back' }
  } catch (err) {
    return { ok: false, ms: Date.now() - t0, error: err instanceof Error ? err.message.slice(0, 200) : 'failed' }
  }
}

/**
 * Returns the row's id at once (the write is not awaited), so the answer can
 * carry it to the client for feedback (gap G4). The id may name a row that
 * failed to write; feedback on it is then refused as unknown.
 */
/** Pending writes, so trace rows (which reference the row) are inserted after it. */
const written = new Map<string, Promise<boolean>>()

/** Whether the row was written (false if it failed or is unknown to this process). */
export function queryLogWritten(id: string): Promise<boolean> {
  return written.get(id) ?? Promise.resolve(false)
}

export function logRagQuery(e: QueryLogEntry, db: QueryLogDb = appDb()): string {
  const id = randomUUID()
  const r = e.retrieval ?? null
  const passages = r?.passages.slice(0, 16).map((p) => ({ path: p.path, chunkIndex: p.chunkIndex, score: Math.round(p.score * 1000) / 1000 })) ?? null
  const write = writeRow(db, {
    id,
    organizationId: e.organizationId,
    userId: e.userId ?? null,
    route: e.route,
    source: e.source,
    question: e.eval ? null : maskSensitive(e.question.slice(0, 1000)).text,
    ...(e.eval ? { isEval: true, evalRunId: e.eval.evalRunId, questionSha256: e.eval.questionSha256, questionEnc: e.eval.questionEnc } : {}),
    state: r?.state ?? null,
    area: r?.area ?? null,
    outcome: e.outcome,
    passages: passages ?? undefined,
    topScore: r?.passages[0]?.score ?? null,
    allMatched: r?.allMatched ?? null,
    cited: e.cited ?? null,
    provider: e.provider ?? null,
    model: e.model ?? null,
    latencyMs: e.latencyMs ?? null,
    versions: versions(),
  }, Boolean(e.eval))
    .then(() => {
      writes++
      return true
    })
    .catch((err: unknown) => {
      // Table or column not created yet, or the database is down: the answer stands, the failure is logged and counted.
      recordFailure(err)
      return false
    })
  written.set(id, write)
  setTimeout(() => written.delete(id), 120_000).unref?.()
  return id
}
