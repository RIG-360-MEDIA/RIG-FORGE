// Gap F12, attack scenario 14: when the office box hangs, a live search fails
// fast (so chat can say "search unavailable") instead of waiting minutes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

test('F12: a hung connector fails a live query within the query limits', async () => {
  const hung = http.createServer(() => { /* never answers */ })
  await new Promise<void>((r) => hung.listen(0, '127.0.0.1', r))
  const port = (hung.address() as AddressInfo).port
  process.env.TRIJYA_NAS_BASE_URL = `http://127.0.0.1:${port}`
  process.env.RAG_QUERY_EMBED_TIMEOUT_MS = '300'
  process.env.RAG_CONNECTOR_EMBED_RETRY_MS = '10'
  delete process.env.HF_API_KEY
  const { embedQuery, resetEmbeddingConnectorPause } = await import('../../lib/rag/embeddings')
  resetEmbeddingConnectorPause()
  const t0 = Date.now()
  await assert.rejects(() => embedQuery('setback for a 200 sq m plot'), /Embedding failed/)
  const ms = Date.now() - t0
  hung.closeAllConnections()
  hung.close()
  // Two tries of 300 ms plus a short backoff; the old path took 4 x 90 s.
  assert.ok(ms < 3000, `took ${ms} ms`)
})
