/**
 * Firm-approved answer shelf (feature 11): database access.
 *
 * The shelf is small (tens to a few hundred entries), so matching loads the
 * active entries of the org and scores them in memory (lib/shelf/match.ts):
 * exact, no vector index to keep in step. Freshness is checked at serve time
 * against the live registry rows, so a changed document stops its answers at
 * once, with no cron to wait for.
 */
import { prisma } from '@/lib/db'
import { withoutOrgScope } from '@/lib/tenant-context'
import { embedQuery, isEmbeddingConfigured } from '@/lib/rag/embeddings'

import {
  bestMatch, describeStale, reviewDate, staleReasons, thresholdsFromEnv,
  type DocSnapshot, type ShelfInput, type ShelfScope, type StaleReason,
} from './match'

export interface ShelfCitation { documentId: string; page: number | null; quote: string }

export interface ServedShelfAnswer {
  id: string
  question: string
  answer: string
  state: string | null
  citations: Array<ShelfCitation & { fileName: string | null; server: string | null; path: string | null }>
  approvedByName: string | null
  approvedAt: string
  reviewBy: string | null
  version: number
  score: number
  /** exact: this question, served as the approved answer. related: a close question; the UI shows it as a link with its own question. */
  kind: 'exact' | 'related'
}

/** How long the shelf waits for a question embedding before matching on wording only. */
export const EMBED_WAIT_MS = 2000

/** The promise's value, or null if it takes longer than ms. */
export function withTimeout<T>(p: Promise<T | null>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms).unref?.())])
}

function embedModel(): string {
  return process.env.HF_EMBEDDING_MODEL?.trim() || 'BAAI/bge-small-en-v1.5'
}

/** The question's vector, or null when embeddings are off or failing (wording-only matching then). */
async function tryEmbed(text: string): Promise<number[] | null> {
  if (!isEmbeddingConfigured()) return null
  try {
    return await embedQuery(text)
  } catch (err) {
    console.warn('[shelf] embedding failed; matching on wording only:', (err as Error).message)
    return null
  }
}

async function currentDocs(ids: string[]): Promise<Map<string, DocSnapshot & { fileName: string; server: string; path: string }>> {
  if (ids.length === 0) return new Map()
  const rows = await prisma.ragDocument.findMany({
    where: { id: { in: ids } },
    select: { id: true, version: true, sha256: true, status: true, fileName: true, server: true, path: true },
  })
  return new Map(rows.map((r) => [r.id, r]))
}

function snapshotOf(json: unknown): DocSnapshot[] {
  return Array.isArray(json) ? (json as DocSnapshot[]) : []
}

/** Marks an entry as needing review, with the reasons in words. */
async function markStale(id: string, reasons: StaleReason[], names: Map<string, string>): Promise<void> {
  const note = reasons.map((r) => describeStale(r, 'documentId' in r ? names.get(r.documentId) : undefined)).join('; ')
  await prisma.approvedAnswer.updateMany({ where: { id, status: 'active' }, data: { status: 'needs_review', staleNote: note.slice(0, 1000) } })
}

/**
 * The approved answer for this question, or null. Never throws: the shelf is
 * an addition to the answer path, and a fault here must not stop an answer.
 */
export async function findShelfAnswer(question: string, scope: ShelfScope): Promise<ServedShelfAnswer | null> {
  try {
    // One read of the whole active shelf (small); no second read per match.
    const entries = await prisma.approvedAnswer.findMany({ where: { status: 'active' }, take: 2000 })
    const byId = new Map(entries.map((e) => [e.id, e]))
    if (entries.length === 0) return null
    const model = embedModel()
    const candidates = entries.map((e) => ({ ...e, embedding: e.embedModel === model ? e.embedding : null }))
    const thresholds = thresholdsFromEnv()
    // An exact match needs no embedding: try it first. Only a related-question
    // search embeds the question, and gives up after EMBED_WAIT_MS (a cold
    // embedding call took 3-20 s in testing; the card must not lag the answer).
    const exactFirst = bestMatch(question, scope, candidates, null, thresholds)
    const vector = exactFirst?.kind === 'exact' ? null : await withTimeout(tryEmbed(question), EMBED_WAIT_MS)
    // Check freshness on the best match; a stale one is set aside and the next best tried.
    const tried = new Set<string>()
    for (let i = 0; i < 3; i++) {
      const m = bestMatch(question, scope, candidates.filter((c) => !tried.has(c.id)), vector, thresholds)
      if (!m) return null
      tried.add(m.id)
      const row = byId.get(m.id)
      if (!row) continue
      const snap = snapshotOf(row.docSnapshot)
      const [docs, approver] = await Promise.all([
        currentDocs(snap.map((s) => s.id)),
        withoutOrgScope(() => prisma.user.findFirst({ where: { id: row.approvedBy }, select: { name: true } })),
      ])
      const reasons = staleReasons(snap, [...docs.values()], row.reviewBy)
      if (reasons.length) {
        await markStale(row.id, reasons, new Map(snap.map((s) => [s.id, docs.get(s.id)?.fileName ?? s.id])))
        continue
      }
      // Counted in the background; the answer does not wait for the write.
      if (m.kind === 'exact') {
        prisma.approvedAnswer.update({ where: { id: row.id }, data: { servedCount: { increment: 1 }, lastServedAt: new Date() } })
          .catch((err: Error) => console.warn('[shelf] served count not saved:', err.message))
      }
      const cites = (Array.isArray(row.citations) ? row.citations : []) as unknown as ShelfCitation[]
      return {
        id: row.id,
        question: row.question,
        answer: row.answer,
        state: row.state,
        citations: cites.map((c) => {
          const d = docs.get(c.documentId)
          return { ...c, fileName: d?.fileName ?? null, server: d?.server ?? null, path: d?.path ?? null }
        }),
        approvedByName: approver?.name ?? null,
        approvedAt: row.approvedAt.toISOString(),
        reviewBy: row.reviewBy?.toISOString() ?? null,
        version: row.version,
        score: Math.round(m.score * 1000) / 1000,
        kind: m.kind,
      }
    }
    return null
  } catch (err) {
    console.warn('[shelf] lookup failed; answering without the shelf:', (err as Error).message)
    return null
  }
}

/** Snapshot of the cited documents as they are now; error when one is unknown. */
async function snapshotFor(documentIds: string[]): Promise<{ snapshot: DocSnapshot[] } | { error: string }> {
  const docs = await currentDocs(documentIds)
  const missing = documentIds.filter((id) => !docs.has(id))
  if (missing.length) return { error: `Unknown document: ${missing.join(', ')}` }
  return { snapshot: documentIds.map((id) => { const d = docs.get(id)!; return { id, version: d.version, sha256: d.sha256, status: d.status } }) }
}

export async function createShelfAnswer(input: ShelfInput, approvedBy: string, fromQueryLogId: string | null): Promise<{ id: string } | { error: string }> {
  const snap = await snapshotFor(input.documentIds)
  if ('error' in snap) return snap
  const now = new Date()
  const vector = await tryEmbed(input.question)
  const row = await prisma.approvedAnswer.create({
    data: {
      question: input.question, aliases: input.aliases, state: input.state, answer: input.answer,
      citations: input.citations as unknown as object, docSnapshot: snap.snapshot as unknown as object,
      embedding: vector ?? [], embedModel: vector ? embedModel() : null,
      approvedBy, approvedAt: now, reviewBy: reviewDate(now, input.reviewDays), fromQueryLogId,
    },
    select: { id: true },
  })
  return row
}

/** Edit and re-approve: new snapshot of the cited documents, new review date, version + 1, active again. */
export async function reapproveShelfAnswer(id: string, input: ShelfInput, approvedBy: string): Promise<{ id: string } | { error: string } | null> {
  const existing = await prisma.approvedAnswer.findFirst({ where: { id }, select: { id: true, version: true } })
  if (!existing) return null
  const snap = await snapshotFor(input.documentIds)
  if ('error' in snap) return snap
  const now = new Date()
  const vector = await tryEmbed(input.question)
  await prisma.approvedAnswer.update({
    where: { id },
    data: {
      question: input.question, aliases: input.aliases, state: input.state, answer: input.answer,
      citations: input.citations as unknown as object, docSnapshot: snap.snapshot as unknown as object,
      embedding: vector ?? [], embedModel: vector ? embedModel() : null,
      status: 'active', staleNote: null, version: existing.version + 1,
      approvedBy, approvedAt: now, reviewBy: reviewDate(now, input.reviewDays),
    },
  })
  return { id }
}

export async function retireShelfAnswer(id: string, note: string | null): Promise<boolean> {
  const r = await prisma.approvedAnswer.updateMany({ where: { id }, data: { status: 'retired', staleNote: note?.slice(0, 1000) || 'retired by an admin' } })
  return r.count > 0
}

/**
 * Admin list. Re-checks freshness of every active entry first, so the
 * "needs review" list is current when the admin opens it.
 */
export async function listShelf(status: 'active' | 'needs_review' | 'retired' | 'all') {
  const active = await prisma.approvedAnswer.findMany({ where: { status: 'active' }, select: { id: true, docSnapshot: true, reviewBy: true } })
  const allIds = [...new Set(active.flatMap((a) => snapshotOf(a.docSnapshot).map((s) => s.id)))]
  const docs = await currentDocs(allIds)
  for (const a of active) {
    const snap = snapshotOf(a.docSnapshot)
    const reasons = staleReasons(snap, snap.map((s) => docs.get(s.id)).filter((d): d is NonNullable<typeof d> => !!d), a.reviewBy)
    if (reasons.length) await markStale(a.id, reasons, new Map(snap.map((s) => [s.id, docs.get(s.id)?.fileName ?? s.id])))
  }
  const rows = await prisma.approvedAnswer.findMany({
    where: status === 'all' ? {} : { status },
    orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
    take: 500,
    select: {
      id: true, question: true, aliases: true, state: true, answer: true, citations: true, status: true, staleNote: true,
      version: true, approvedBy: true, approvedAt: true, reviewBy: true, servedCount: true, lastServedAt: true, fromQueryLogId: true,
    },
  })
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.approvedBy))] } }, select: { id: true, name: true } })
  const nameById = new Map(users.map((u) => [u.id, u.name]))
  const counts = await prisma.approvedAnswer.groupBy({ by: ['status'], _count: { _all: true } })
  return {
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
    items: rows.map((r) => ({ ...r, approvedByName: nameById.get(r.approvedBy) ?? null })),
  }
}
