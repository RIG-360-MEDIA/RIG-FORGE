// Index writers vs the hybrid collection (lib/rag/index-guard.ts). Stubs only: no Qdrant, no rag-core.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  createCollectionInfoCache, DenseWriteRefusedError, SparseWriteFailedError, sparseNamesOf, writeChunks, writeSparseEnabled,
  type PointWriter, type SparseClient, type WriteDeps, type WritePoint,
} from '../../lib/rag/index-guard'
import { REGISTRY_PAYLOAD_KEYS } from '../../lib/registry/payload'
import { textHashOf } from '../../lib/rag/v2/group'

const DENSE_ONLY = { config: { params: { vectors: { size: 4, distance: 'Cosine' } } } }
const HYBRID = { config: { params: { vectors: { size: 4, distance: 'Cosine' }, sparse_vectors: { bm25: {} } } } }
const OTHER_SPARSE = { config: { params: { vectors: { size: 4, distance: 'Cosine' }, sparse_vectors: { splade: {} } } } }

const chunk = (i: number, text = `passage ${i} setback rules`) => ({
  organizationId: 'trijya', server: 'bylaws', path: '/b/UK/act.pdf', fileName: 'act.pdf', chunkIndex: i, text, vector: [i, 0, 0, 1],
})
const idOf = (c: { chunkIndex: number; path: string }) => `${c.path}#${c.chunkIndex}`

class StubWriter implements PointWriter {
  upserts: Array<{ collection: string; points: WritePoint[] }> = []
  retrieves: string[][] = []
  stored = new Map<string, Record<string, unknown>>()
  failRetrieve = false
  async upsert(collection: string, points: WritePoint[]) { this.upserts.push({ collection, points }) }
  async retrieve(_c: string, ids: string[]) {
    this.retrieves.push(ids)
    if (this.failRetrieve) throw new Error('qdrant down')
    return ids.filter((id) => this.stored.has(id)).map((id) => ({ id, payload: this.stored.get(id)! }))
  }
}

class StubSparse implements SparseClient {
  calls: Array<{ texts: string[]; avgdl: number }> = []
  fail: Error | null = null
  failOnCall = 0
  async sparseDocuments(texts: string[], avgdl: number) {
    this.calls.push({ texts, avgdl })
    if (this.fail && (!this.failOnCall || this.calls.length >= this.failOnCall)) throw this.fail
    return texts.map((_, i) => ({ indices: [i + 1, i + 7], values: [0.5, 0.25] }))
  }
}

function deps(info: unknown, o: { env?: Record<string, string>; sparse?: StubSparse; writer?: StubWriter; infoFails?: boolean } = {}) {
  const writer = o.writer ?? new StubWriter()
  const sparse = o.sparse ?? new StubSparse()
  const logs: string[] = []
  let infoCalls = 0
  const d: WriteDeps = {
    info: createCollectionInfoCache({ async getCollection() { infoCalls++; if (o.infoFails) throw new Error('503'); return info } }),
    writer, sparse, idOf, log: (m) => logs.push(m), env: o.env ?? {},
  }
  return { d, writer, sparse, logs, infoCalls: () => infoCalls }
}

test('flag: off unless RAG_INDEX_WRITE_SPARSE is 1 or true', () => {
  assert.equal(writeSparseEnabled({}), false)
  assert.equal(writeSparseEnabled({ RAG_INDEX_WRITE_SPARSE: '0' }), false)
  assert.equal(writeSparseEnabled({ RAG_INDEX_WRITE_SPARSE: '1' }), true)
  assert.equal(writeSparseEnabled({ RAG_INDEX_WRITE_SPARSE: 'TRUE' }), true)
})

test('sparseNamesOf reads the sparse config, tolerating junk', () => {
  assert.deepEqual(sparseNamesOf(HYBRID), ['bm25'])
  assert.deepEqual(sparseNamesOf(DENSE_ONLY), [])
  assert.deepEqual(sparseNamesOf(null), [])
  assert.deepEqual(sparseNamesOf({ config: { params: { sparse_vectors: {} } } }), [])
})

test('GUARD: a dense-only write to a collection with a sparse vector is refused, loudly, and writes nothing', async () => {
  const { d, writer, logs } = deps(HYBRID)
  await assert.rejects(() => writeChunks([chunk(0), chunk(1)], 'bylaws_hybrid', d), (e) => {
    assert.ok(e instanceof DenseWriteRefusedError)
    assert.match((e as Error).message, /bylaws_hybrid/)
    assert.match((e as Error).message, /sparse/i)
    assert.match((e as Error).message, /RAG_INDEX_WRITE_SPARSE/)
    return true
  })
  assert.equal(writer.upserts.length, 0)
  assert.equal(writer.retrieves.length, 0)
  assert.ok(logs.some((l) => /REFUSED/.test(l) && /bylaws_hybrid/.test(l)), 'a log line names the refusal')
})

test('GUARD: allows a dense-only write to a dense-only collection, same point shape as before', async () => {
  const { d, writer, sparse } = deps(DENSE_ONLY)
  await writeChunks([chunk(0), chunk(1)], 'nas_documents', d)
  assert.equal(sparse.calls.length, 0)
  assert.equal(writer.retrieves.length, 0, 'no extra read on the dense path')
  assert.equal(writer.upserts.length, 1)
  const p = writer.upserts[0]!.points[0]!
  assert.deepEqual(p.vector, [0, 0, 0, 1])
  assert.deepEqual(Object.keys(p.payload).sort(), ['chunkIndex', 'fileName', 'organizationId', 'path', 'server', 'text'])
})

test('GUARD: the flag does not make a sparse write to a collection that has none', async () => {
  const { d, writer, sparse } = deps(DENSE_ONLY, { env: { RAG_INDEX_WRITE_SPARSE: '1', RAG_INDEX_SPARSE_AVGDL: '90' } })
  await writeChunks([chunk(0)], 'nas_documents', d)
  assert.equal(sparse.calls.length, 0)
  assert.deepEqual(writer.upserts[0]!.points[0]!.vector, [0, 0, 0, 1])
})

test('GUARD: a collection whose sparse vector is not bm25 is refused even with the flag on', async () => {
  const { d, writer } = deps(OTHER_SPARSE, { env: { RAG_INDEX_WRITE_SPARSE: '1', RAG_INDEX_SPARSE_AVGDL: '90' } })
  await assert.rejects(() => writeChunks([chunk(0)], 'c', d), DenseWriteRefusedError)
  assert.equal(writer.upserts.length, 0)
})

test('GUARD: if the collection info cannot be read the write is refused (fail closed)', async () => {
  const { d, writer, logs } = deps(DENSE_ONLY, { infoFails: true })
  await assert.rejects(() => writeChunks([chunk(0)], 'c', d), DenseWriteRefusedError)
  assert.equal(writer.upserts.length, 0)
  assert.ok(logs.some((l) => /REFUSED/.test(l)))
})

test('GUARD: collection info is cached; a failed read is not cached', async () => {
  let t = 0
  let calls = 0
  let fail = true
  const cache = createCollectionInfoCache({ async getCollection() { calls++; if (fail) throw new Error('x'); return HYBRID } }, { ttlMs: 1000, now: () => t })
  await assert.rejects(() => cache.get('c'))
  fail = false
  assert.deepEqual(sparseNamesOf(await cache.get('c')), ['bm25'])
  await cache.get('c'); await cache.get('c')
  assert.equal(calls, 2, 'one failed + one good read, then served from cache')
  t = 5000
  await cache.get('c')
  assert.equal(calls, 3, 'expires after the ttl')
  cache.forget('c')
  await cache.get('c')
  assert.equal(calls, 4)
})

test('SPARSE PATH: writes dense and bm25 together under named vectors', async () => {
  const { d, writer, sparse } = deps(HYBRID, { env: { RAG_INDEX_WRITE_SPARSE: '1', RAG_INDEX_SPARSE_AVGDL: '85.5' } })
  await writeChunks([chunk(0), chunk(1)], 'bylaws_hybrid', d)
  assert.equal(sparse.calls.length, 1)
  assert.equal(sparse.calls[0]!.avgdl, 85.5)
  assert.deepEqual(sparse.calls[0]!.texts, ['passage 0 setback rules', 'passage 1 setback rules'])
  const pts = writer.upserts.flatMap((u) => u.points)
  assert.equal(pts.length, 2)
  assert.deepEqual(pts[0]!.vector, { '': [0, 0, 0, 1], bm25: { indices: [1, 7], values: [0.5, 0.25] } })
  assert.deepEqual(pts[1]!.vector, { '': [1, 0, 0, 1], bm25: { indices: [2, 8], values: [0.5, 0.25] } })
  assert.equal(pts[0]!.payload.textHash, textHashOf('passage 0 setback rules'))
})

test('SPARSE PATH: needs the collection avgdl; without it nothing is written', async () => {
  const { d, writer, sparse } = deps(HYBRID, { env: { RAG_INDEX_WRITE_SPARSE: '1' } })
  await assert.rejects(() => writeChunks([chunk(0)], 'c', d), (e) => e instanceof SparseWriteFailedError && /RAG_INDEX_SPARSE_AVGDL/.test((e as Error).message))
  assert.equal(sparse.calls.length, 0)
  assert.equal(writer.upserts.length, 0)
})

test('SPARSE PATH: registry fields and every other non-chunk field survive a rewrite; chunk fields and textHash are refreshed', async () => {
  const writer = new StubWriter()
  const registry: Record<string, unknown> = {}
  for (const k of REGISTRY_PAYLOAD_KEYS) registry[k] = `v-${k}`
  registry.superseded = false
  registry.amendedByNames = ['G.O. 12']
  writer.stored.set(idOf(chunk(0)), {
    organizationId: 'trijya', server: 'bylaws', path: '/b/UK/act.pdf', fileName: 'act.pdf', chunkIndex: 0, text: 'OLD TEXT', textHash: 'oldhash',
    ...registry, page: 3,
  })
  const { d } = deps(HYBRID, { writer, env: { RAG_INDEX_WRITE_SPARSE: '1', RAG_INDEX_SPARSE_AVGDL: '90' } })
  await writeChunks([chunk(0, 'NEW TEXT about setbacks'), chunk(1)], 'bylaws_hybrid', d)
  const [p0, p1] = writer.upserts.flatMap((u) => u.points)
  for (const k of REGISTRY_PAYLOAD_KEYS) assert.deepEqual(p0!.payload[k], registry[k], `registry field ${k} kept`)
  assert.equal(p0!.payload.page, 3, 'other existing fields kept')
  assert.equal(p0!.payload.text, 'NEW TEXT about setbacks')
  assert.equal(p0!.payload.textHash, textHashOf('NEW TEXT about setbacks'))
  assert.equal(p1!.payload.docId, undefined, 'a brand-new chunk has no registry fields to carry')
})

test('SPARSE PATH: registry source fields (if wired) win over the old ones', async () => {
  const writer = new StubWriter()
  writer.stored.set(idOf(chunk(0)), { path: '/b/UK/act.pdf', status: 'draft', docId: 'D1' })
  const { d } = deps(HYBRID, { writer, env: { RAG_INDEX_WRITE_SPARSE: '1', RAG_INDEX_SPARSE_AVGDL: '90' } })
  d.registry = async () => ({ docId: 'D1', status: 'in_force' })
  await writeChunks([chunk(0)], 'c', d)
  assert.equal(writer.upserts[0]!.points[0]!.payload.status, 'in_force')
})

test('SPARSE PATH: a sparse client failure writes NOTHING (no half point, no half document)', async () => {
  const sparse = new StubSparse(); sparse.fail = new Error('rag-core 502')
  const { d, writer, logs } = deps(HYBRID, { sparse, env: { RAG_INDEX_WRITE_SPARSE: '1', RAG_INDEX_SPARSE_AVGDL: '90' } })
  await assert.rejects(() => writeChunks([chunk(0), chunk(1)], 'c', d), (e) => e instanceof SparseWriteFailedError && /rag-core 502/.test((e as Error).message))
  assert.equal(writer.upserts.length, 0)
  assert.ok(logs.some((l) => /sparse/i.test(l)))
})

test('SPARSE PATH: a failure on a later sparse batch still writes nothing from earlier batches', async () => {
  const sparse = new StubSparse(); sparse.fail = new Error('timeout'); sparse.failOnCall = 2
  const { d, writer } = deps(HYBRID, { sparse, env: { RAG_INDEX_WRITE_SPARSE: '1', RAG_INDEX_SPARSE_AVGDL: '90' } })
  const many = Array.from({ length: 300 }, (_, i) => chunk(i)) // 300 > one sparse batch of 64
  await assert.rejects(() => writeChunks(many, 'c', d), SparseWriteFailedError)
  assert.ok(sparse.calls.length >= 2)
  assert.equal(writer.upserts.length, 0)
})

test('SPARSE PATH: a wrong-length or empty sparse answer writes nothing', async () => {
  for (const bad of [[], [{ indices: [], values: [] }, { indices: [1], values: [1] }]]) {
    const sparse = new StubSparse()
    sparse.sparseDocuments = async () => bad
    const { d, writer } = deps(HYBRID, { sparse, env: { RAG_INDEX_WRITE_SPARSE: '1', RAG_INDEX_SPARSE_AVGDL: '90' } })
    await assert.rejects(() => writeChunks([chunk(0), chunk(1)], 'c', d), SparseWriteFailedError)
    assert.equal(writer.upserts.length, 0)
  }
})

test('SPARSE PATH: if the existing payloads cannot be read nothing is written (would drop registry fields)', async () => {
  const writer = new StubWriter(); writer.failRetrieve = true
  const { d } = deps(HYBRID, { writer, env: { RAG_INDEX_WRITE_SPARSE: '1', RAG_INDEX_SPARSE_AVGDL: '90' } })
  await assert.rejects(() => writeChunks([chunk(0)], 'c', d), SparseWriteFailedError)
  assert.equal(writer.upserts.length, 0)
})

test('SPARSE PATH: large documents are written in batches of 256', async () => {
  const { d, writer } = deps(HYBRID, { env: { RAG_INDEX_WRITE_SPARSE: '1', RAG_INDEX_SPARSE_AVGDL: '90' } })
  await writeChunks(Array.from({ length: 600 }, (_, i) => chunk(i)), 'c', d)
  assert.deepEqual(writer.upserts.map((u) => u.points.length), [256, 256, 88])
})

test('extra chunk fields (page) are written on both paths and never override the chunk\'s own fields', async () => {
  const withExtra = { ...chunk(0), extra: { page: 7, reader: 'ocr-dots', text: 'HIJACK' } }
  const dense = deps(DENSE_ONLY)
  await writeChunks([withExtra], 'nas_documents', dense.d)
  assert.equal(dense.writer.upserts[0]!.points[0]!.payload.page, 7)
  assert.equal(dense.writer.upserts[0]!.points[0]!.payload.text, 'passage 0 setback rules')
  const sp = deps(HYBRID, { env: { RAG_INDEX_WRITE_SPARSE: '1', RAG_INDEX_SPARSE_AVGDL: '90' } })
  await writeChunks([withExtra], 'bylaws_hybrid', sp.d)
  const pl = sp.writer.upserts[0]!.points[0]!.payload
  assert.equal(pl.page, 7); assert.equal(pl.reader, 'ocr-dots'); assert.equal(pl.text, 'passage 0 setback rules')
})
