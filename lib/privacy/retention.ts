/**
 * DPDP retention and erasure for the RAG logs (gap A14; runbook
 * docs/runbooks/dpdp-erasure.md).
 *
 * - Retention: RagQueryLog and RagFeedback rows older than RAG_LOG_RETENTION_DAYS
 *   (default 365, never under 30) are deleted daily by /api/cron/rag-retention.
 * - Erasure: everything stored about one person's questions and chats: their
 *   RagQueryLog rows, their RagFeedback (and any feedback on their questions),
 *   and their assistant conversations with every message in them. Always run
 *   as a dry run first (counts only), then for real.
 *
 * Both run inside the current company's tenant context (lib/db.ts scopes every
 * call); the cron runs once per company.
 */
import { prisma } from '@/lib/db'

/** The tables these jobs touch; injectable so tests can use a fake. */
export type RetentionDb = Pick<typeof prisma, 'ragFeedback' | 'ragQueryLog' | 'assistantConversation' | 'assistantMessage' | '$transaction'>

const DAY_MS = 86_400_000
const MIN_DAYS = 30
const DEFAULT_DAYS = 365

export function retentionDays(raw = process.env.RAG_LOG_RETENTION_DAYS): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_DAYS
  return Math.max(MIN_DAYS, Math.floor(n))
}

export function retentionCutoff(now = new Date(), days = retentionDays()): Date {
  return new Date(now.getTime() - days * DAY_MS)
}

export interface RetentionResult {
  cutoff: string
  days: number
  dryRun: boolean
  queryLogs: number
  feedback: number
  skipped?: string[]
}

function missingTable(err: unknown): boolean {
  const e = err as { code?: string; meta?: { code?: string } } | null
  return e?.code === 'P2021' || e?.meta?.code === '42P01'
}

/** Delete (or count, when dryRun) RAG log rows older than the retention window. */
export async function runRagRetention(opts: { dryRun?: boolean; now?: Date } = {}, db: RetentionDb = prisma): Promise<RetentionResult> {
  const days = retentionDays()
  const cutoff = retentionCutoff(opts.now ?? new Date(), days)
  const where = { createdAt: { lt: cutoff } }
  const out: RetentionResult = { cutoff: cutoff.toISOString(), days, dryRun: !!opts.dryRun, queryLogs: 0, feedback: 0 }
  const skipped: string[] = []
  // Feedback first: it points at query log rows.
  try {
    out.feedback = opts.dryRun ? await db.ragFeedback.count({ where }) : (await db.ragFeedback.deleteMany({ where })).count
  } catch (err) {
    if (!missingTable(err)) throw err
    skipped.push('RagFeedback (table not created)')
  }
  try {
    out.queryLogs = opts.dryRun ? await db.ragQueryLog.count({ where }) : (await db.ragQueryLog.deleteMany({ where })).count
  } catch (err) {
    if (!missingTable(err)) throw err
    skipped.push('RagQueryLog (table not created)')
  }
  if (skipped.length) out.skipped = skipped
  return out
}

export interface ErasureCounts {
  userId: string
  dryRun: boolean
  queryLogs: number
  feedback: number
  conversations: number
  messages: number
  skipped?: string[]
}

/**
 * Erase one person's RAG logs, feedback and assistant chats in the current
 * company. dryRun: counts only, nothing changes. Not erased (kept for
 * accountability, see the runbook): AssistantAuditLog (actions the person
 * confirmed), registry/rule/policy history (admin edits), AssistantUsage
 * (hourly counters without content).
 */
export async function eraseUserData(userId: string, opts: { dryRun: boolean }, db: RetentionDb = prisma): Promise<ErasureCounts> {
  if (!userId || typeof userId !== 'string') throw new Error('userId is required')
  const out: ErasureCounts = { userId, dryRun: opts.dryRun, queryLogs: 0, feedback: 0, conversations: 0, messages: 0 }
  const skipped: string[] = []

  const convIds = (await db.assistantConversation.findMany({ where: { userId }, select: { id: true } })).map((c) => c.id)
  out.conversations = convIds.length
  out.messages = convIds.length ? await db.assistantMessage.count({ where: { conversationId: { in: convIds } } }) : 0

  let logIds: string[] = []
  try {
    logIds = (await db.ragQueryLog.findMany({ where: { userId }, select: { id: true } })).map((l) => l.id)
    out.queryLogs = logIds.length
  } catch (err) {
    if (!missingTable(err)) throw err
    skipped.push('RagQueryLog (table not created)')
  }
  const feedbackWhere = { OR: [{ userId }, ...(logIds.length ? [{ queryLogId: { in: logIds } }] : [])] }
  let feedbackTable = true
  try {
    out.feedback = await db.ragFeedback.count({ where: feedbackWhere })
  } catch (err) {
    if (!missingTable(err)) throw err
    feedbackTable = false
    skipped.push('RagFeedback (table not created)')
  }
  if (skipped.length) out.skipped = skipped
  if (opts.dryRun) return out

  await db.$transaction(async (tx) => {
    if (feedbackTable) await tx.ragFeedback.deleteMany({ where: feedbackWhere })
    if (logIds.length) await tx.ragQueryLog.deleteMany({ where: { id: { in: logIds } } })
    if (convIds.length) {
      await tx.assistantMessage.deleteMany({ where: { conversationId: { in: convIds } } })
      // Audit log rows keep the action but lose the link (onDelete: SetNull).
      await tx.assistantConversation.deleteMany({ where: { id: { in: convIds } } })
    }
  })
  return out
}
