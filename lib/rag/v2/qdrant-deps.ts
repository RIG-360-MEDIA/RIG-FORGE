/**
 * The live dependencies of retrieval v2: Qdrant (read client, privacy guard
 * on every payload), the e5 embedder, rag-core sparse / xlit / rerank. Kept
 * apart from retrieve-v2.ts so the tests run it on fixtures.
 */
import { resolveCollectionName, CollectionMissingError } from '../aliases'
import { embedQueries } from '../embeddings'
import { httpRagCore } from '../hybrid'
import { ensureCollection, getClient, guardPayload, SearchIndexUnavailableError, type ChunkPayload } from '../qdrant'
import { RerankBreaker, type RerankClient } from './rerank-gate'
import type { V2Deps } from './retrieve-v2'
import { v2Settings } from './settings'
import type { Candidate, UnitPayload } from './types'

const settings = v2Settings()
/** One breaker per process for the reranker service. */
export const rerankBreaker = new RerankBreaker({ failures: settings.rerank.breakerFailures, windowMs: settings.rerank.breakerWindowMs, openMs: settings.rerank.breakerOpenMs })

const rerankClient: RerankClient = {
  async rerank(query, passages) {
    // The gate applies its own timeout; this call's own (RAG_CORE_RERANK_TIMEOUT_MS) only bounds the socket.
    return httpRagCore.rerank(query, passages, settings.rerank.requireGpu ? { requireGpu: true } : undefined)
  },
}

function isMissing(e: unknown): boolean {
  return (e as { status?: number } | null)?.status === 404
}

export const liveDeps: V2Deps = {
  async resolveCollection(name) {
    try {
      const r = await resolveCollectionName(getClient(), name)
      await ensureCollection(r.collection)
      return r.collection
    } catch (e) {
      if (e instanceof CollectionMissingError) throw new SearchIndexUnavailableError(name, e.message)
      throw e
    }
  },
  embed: embedQueries,
  sparse: (texts) => httpRagCore.sparse(texts),
  xlit: (text, k) => httpRagCore.xlit(text, k),
  async queryBatch(collection, requests) {
    const sparseName = settings.sparseVector
    let res
    try {
      res = await getClient().queryBatch(collection, { searches: requests as never })
    } catch (e) {
      if (isMissing(e)) throw new SearchIndexUnavailableError(collection, 'it disappeared while the app was running')
      throw e
    }
    return res.map((batch, i) => {
      const req = requests[i]!
      const channel = 'prefetch' in req ? 'fused' : req.using === sparseName ? 'sparse' : 'dense'
      return batch.points.flatMap((p): Candidate[] => {
        const pl = guardPayload(p.payload as unknown as ChunkPayload)
        if (!pl) return []
        const payload = { ...(p.payload as Record<string, unknown>), ...pl } as unknown as UnitPayload
        return [{ pointId: String(p.id), payload, [channel]: p.score }]
      })
    })
  },
  rerank: rerankClient,
  breaker: rerankBreaker,
}
