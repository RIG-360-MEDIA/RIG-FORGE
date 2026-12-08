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
}

function versions() {
  return {
    embedder: process.env.HF_EMBEDDING_MODEL ?? null,
    collections: [process.env.QDRANT_BYLAWS_COLLECTION ?? null, process.env.QDRANT_COLLECTION ?? null],
    commit: (process.env.RENDER_GIT_COMMIT ?? '').slice(0, 12) || null,
  }
}

let failures = 0

/**
 * Returns the row's id at once (the write is not awaited), so the answer can
 * carry it to the client for feedback (gap G4). The id may name a row that
 * failed to write; feedback on it is then refused as unknown.
 */
export function logRagQuery(e: QueryLogEntry): string {
  const id = randomUUID()
  const r = e.retrieval ?? null
  const passages = r?.passages.slice(0, 16).map((p) => ({ path: p.path, chunkIndex: p.chunkIndex, score: Math.round(p.score * 1000) / 1000 })) ?? null
  prisma.ragQueryLog
    .create({
      data: {
        id,
        organizationId: e.organizationId,
        userId: e.userId ?? null,
        route: e.route,
        source: e.source,
        question: maskSensitive(e.question.slice(0, 1000)).text,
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
      },
    })
    .catch((err: unknown) => {
      // Table not created yet, or the database is down: the answer stands.
      failures++
      if (failures % 50 === 1) console.warn('[rag-query-log] write failed', failures, err instanceof Error ? err.message.slice(0, 160) : err)
    })
  return id
}
