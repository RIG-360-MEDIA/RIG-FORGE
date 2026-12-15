/**
 * Fusion for retrieval v2 (plan ST1.03.01; architecture K15).
 *
 * - Weighted reciprocal rank fusion: score(d) = sum_l w_l / (k + rank_l(d)),
 *   rank from 1, k = 60 (Cormack, Clarke and Buettcher 2009). With all
 *   weights 1 it equals lib/rag/hybrid.ts rrfFuse.
 * - Distribution-based score fusion (DBSF, as Qdrant implements it): each
 *   list's scores are normalised by mean +/- 3 standard deviations to 0..1
 *   (clamped), then summed (weighted).
 * - The Qdrant Query API request for the server-side variant (dense + sparse
 *   prefetch, fusion), never with a score_threshold: no cosine floor.
 */
import type { Candidate } from './types'
import type { Fusion } from './settings'

export interface Fused {
  id: string
  score: number
  /** How many lists held it. */
  lists: number
}

export interface RankedList {
  ids: string[]
  weight?: number
  /** Raw scores, same order as ids (DBSF only). */
  scores?: number[]
}

export function rrf(lists: RankedList[], k = 60): Fused[] {
  const acc = new Map<string, { score: number; lists: number; first: number }>()
  let order = 0
  for (const list of lists) {
    const w = list.weight ?? 1
    const seen = new Set<string>()
    list.ids.forEach((id, i) => {
      if (seen.has(id)) return
      seen.add(id)
      const cur = acc.get(id) ?? { score: 0, lists: 0, first: order++ }
      cur.score += w / (k + i + 1)
      cur.lists += 1
      acc.set(id, cur)
    })
  }
  return sorted(acc)
}

export function dbsf(lists: RankedList[]): Fused[] {
  const acc = new Map<string, { score: number; lists: number; first: number }>()
  let order = 0
  for (const list of lists) {
    const w = list.weight ?? 1
    const s = list.scores ?? list.ids.map((_, i) => list.ids.length - i)
    const mean = s.reduce((a, b) => a + b, 0) / Math.max(s.length, 1)
    const sd = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(s.length, 1))
    const lo = mean - 3 * sd, hi = mean + 3 * sd
    const seen = new Set<string>()
    list.ids.forEach((id, i) => {
      if (seen.has(id)) return
      seen.add(id)
      const norm = hi > lo ? Math.min(1, Math.max(0, (s[i]! - lo) / (hi - lo))) : 0.5
      const cur = acc.get(id) ?? { score: 0, lists: 0, first: order++ }
      cur.score += w * norm
      cur.lists += 1
      acc.set(id, cur)
    })
  }
  return sorted(acc)
}

function sorted(acc: Map<string, { score: number; lists: number; first: number }>): Fused[] {
  return [...acc.entries()]
    .sort((a, b) => b[1].score - a[1].score || a[1].first - b[1].first)
    .map(([id, v]) => ({ id, score: v.score, lists: v.lists }))
}

export function fuse(method: Fusion, lists: RankedList[], k = 60): Fused[] {
  return method === 'dbsf' ? dbsf(lists) : rrf(lists, k)
}

/** Dense and sparse lists of one pass, fused; per-channel scores kept on the candidates. */
export function fuseChannels(method: Fusion, dense: Candidate[], sparse: Candidate[] | null, k = 60): { order: Fused[]; byId: Map<string, Candidate> } {
  const byId = new Map<string, Candidate>()
  for (const c of dense) byId.set(c.pointId, { ...c })
  for (const c of sparse ?? []) {
    const had = byId.get(c.pointId)
    byId.set(c.pointId, had ? { ...had, sparse: c.sparse } : { ...c })
  }
  const lists: RankedList[] = [{ ids: dense.map((c) => c.pointId), scores: dense.map((c) => c.dense ?? 0) }]
  if (sparse) lists.push({ ids: sparse.map((c) => c.pointId), scores: sparse.map((c) => c.sparse ?? 0) })
  return { order: fuse(method, lists, k), byId }
}

export interface SparseVector {
  indices: number[]
  values: number[]
}

export type QdrantFilter = { must?: unknown[]; must_not?: unknown[]; should?: unknown[]; min_should?: unknown }

/** Server-side variant: one Query API request, dense + sparse prefetch, fusion. No score_threshold. */
export function hybridQueryRequest(opts: {
  dense: number[]
  sparse: SparseVector | null
  filter: QdrantFilter
  pool: number
  fusion: Fusion
  denseVector: string
  sparseVector: string
}): Record<string, unknown> {
  const prefetch: Array<Record<string, unknown>> = [
    { query: opts.dense, ...(opts.denseVector ? { using: opts.denseVector } : {}), filter: opts.filter, limit: opts.pool },
  ]
  if (opts.sparse && opts.sparse.indices.length) {
    prefetch.push({ query: { indices: opts.sparse.indices, values: opts.sparse.values }, using: opts.sparseVector, filter: opts.filter, limit: opts.pool })
  }
  return { prefetch, query: { fusion: opts.fusion }, filter: opts.filter, limit: opts.pool, with_payload: true, with_vector: false }
}

/** Client-side variant: the two channel searches of one pass (a Query API batch). No score_threshold. */
export function channelRequests(opts: {
  dense: number[]
  sparse: SparseVector | null
  filter: QdrantFilter
  pool: number
  denseVector: string
  sparseVector: string
}): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [
    { query: opts.dense, ...(opts.denseVector ? { using: opts.denseVector } : {}), filter: opts.filter, limit: opts.pool, with_payload: true, with_vector: false },
  ]
  if (opts.sparse && opts.sparse.indices.length) {
    out.push({ query: { indices: opts.sparse.indices, values: opts.sparse.values }, using: opts.sparseVector, filter: opts.filter, limit: opts.pool, with_payload: true, with_vector: false })
  }
  return out
}
