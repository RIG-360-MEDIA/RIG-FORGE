// A fixture Qdrant for retrieval v2 tests: applies the real filters (scope-policy passesFilter),
// scores dense by dot product and sparse by term overlap, records every request.
import { passesFilter } from '../../../lib/rag/v2/scope-policy'
import { RerankBreaker, type RerankClient } from '../../../lib/rag/v2/rerank-gate'
import type { V2Deps } from '../../../lib/rag/v2/retrieve-v2'
import type { Candidate, UnitPayload } from '../../../lib/rag/v2/types'
import type { QdrantFilter, SparseVector } from '../../../lib/rag/v2/fusion'

export interface FixturePoint {
  id: string
  vector: number[]
  terms?: number[]
  payload: Partial<UnitPayload> & { path: string; text: string }
}

export function pt(id: string, vector: number[], payload: FixturePoint['payload'], terms: number[] = []): FixturePoint {
  return { id, vector, terms, payload }
}

const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0)

export function fullPayload(p: FixturePoint['payload']): UnitPayload {
  return { organizationId: 'trijya', server: 'bylaws', fileName: p.path.split('/').pop()!, chunkIndex: 0, ...p } as UnitPayload
}

export interface FakeOptions {
  collections?: Record<string, FixturePoint[]>
  aliases?: Record<string, string>
  queryVector?: number[]
  sparseFails?: boolean
  sparseSearchFails?: boolean
  rerank?: RerankClient
}

export function fakeDeps(points: FixturePoint[], o: FakeOptions = {}) {
  const collections = o.collections ?? { trijya_bylaws_e5: points }
  const aliases = o.aliases ?? {}
  const requests: Array<{ collection: string; request: Record<string, unknown> }> = []
  const resolved: string[] = []
  const deps: V2Deps = {
    async resolveCollection(name) {
      resolved.push(name)
      if (collections[name]) return name
      const target = aliases[name]
      if (target && collections[target]) return target
      throw new Error(`Search index "${name}" is unavailable`)
    },
    async embed(texts) { return texts.map(() => o.queryVector ?? [1, 0, 0, 0]) },
    async sparse(texts) {
      if (o.sparseFails) throw new Error('rag-core down')
      return texts.map(() => ({ indices: [1, 2], values: [1, 1] }))
    },
    async xlit() { return [] },
    async queryBatch(collection, reqs) {
      for (const r of reqs) requests.push({ collection, request: r })
      const pts = collections[collection] ?? []
      return reqs.map((r) => {
        const sparse = typeof r.query === 'object' && !Array.isArray(r.query) && 'indices' in (r.query as object)
        if (sparse && o.sparseSearchFails) throw new Error('sparse vector "bm25" not found')
        const filter = r.filter as QdrantFilter
        const limit = r.limit as number
        const scored = pts
          .filter((p) => passesFilter(fullPayload(p.payload), filter))
          .map((p): Candidate & { s: number } => {
            const s = sparse
              ? (r.query as SparseVector).indices.filter((i) => p.terms?.includes(i)).length
              : dot(r.query as number[], p.vector)
            return { pointId: p.id, payload: fullPayload(p.payload), ...(sparse ? { sparse: s } : { dense: s }), s }
          })
          .filter((c) => !sparse || c.s > 0)
          .sort((a, b) => b.s - a.s)
          .slice(0, limit)
        return scored.map(({ s: _s, ...c }) => c)
      })
    },
    rerank: o.rerank ?? { async rerank(_q, passages) { return passages.map(() => 0.9) } },
    breaker: new RerankBreaker({ failures: 5, windowMs: 60_000, openMs: 60_000 }),
  }
  return { deps, requests, resolved }
}
