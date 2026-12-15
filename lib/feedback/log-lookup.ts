/**
 * The query-log row a feedback vote belongs to (the caller's own, in this
 * company: auto-scoped by lib/db).
 *
 * Expand-then-deploy (RT-B-01): isEval exists only after the owner applies
 * prisma/manual/2026-12-15-rag-query-log-eval.sql. Before that no eval row can
 * exist, so the row is not eval and the column is not selected.
 */
import { prisma } from '@/lib/db'
import { hasColumns, type SchemaProbeClient } from '@/lib/schema-features'

export type FeedbackLogDb = Pick<typeof prisma, 'ragQueryLog'> & SchemaProbeClient

export interface FeedbackLog { id: string; route: string; isEval: boolean }

export async function findFeedbackLog(queryLogId: string, userId: string, db: FeedbackLogDb = prisma as unknown as FeedbackLogDb): Promise<FeedbackLog | null> {
  const where = { id: queryLogId, userId }
  if (await hasColumns('RagQueryLog', ['isEval'], db)) {
    return db.ragQueryLog.findFirst({ where, select: { id: true, route: true, isEval: true } })
  }
  const row = await db.ragQueryLog.findFirst({ where, select: { id: true, route: true } })
  return row ? { ...row, isEval: false } : null
}
