// One writer for bylaws payloads (plan P2 ST2.04.01 bar, S2.06/S2.07): with
// FORGE_INGEST_PROJECTION=1 the app's index path (lib/rag/index-core.ts) and
// the payload sync (scripts/registry-sync-payload.ts) write what
// lib/registry/projection.ts builds, nothing of their own. Off: as before.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { documentPayload, projectionDocs, ProjectionInvariantError, type RegistryRowV2 } from '../../lib/registry/projection'
import {
  langOf, mergeProjected, projectChunks, projectionWriterEnabled, registryProjectionHook, syncPayloads, COLLAPSED_ONLY_KEYS,
} from '../../lib/registry/projection-writer'

const row = (id: string, over: Partial<RegistryRowV2> = {}): RegistryRowV2 => ({
  id, server: 'WD', path: `/By_Laws/UK/${id}.pdf`, fileName: `${id}.pdf`, status: 'notified', familyId: null, supersedesId: null, amendsId: null,
  effectiveFrom: null, year: null, dateSource: null, reviewStatus: 'approved', jurisdictionState: 'Uttarakhand', jurisdictionCity: null, docType: 'bylaw',
  workId: null, validFrom: null, validTo: null, instrumentKind: 'principal', copyClusterId: null, approved: {}, ...over,
})
const doc = { organizationId: 'trijya', server: 'WD', path: '/By_Laws/UK/a.pdf', fileName: 'a.pdf' }
const chunks = [{ index: 0, text: 'Setback 3.0 m for plots up to 150 sq m' }, { index: 1, text: 'भवन की ऊँचाई 15 मीटर' }]

test('flag: on only when FORGE_INGEST_PROJECTION is exactly 1', () => {
  assert.equal(projectionWriterEnabled({}), false)
  assert.equal(projectionWriterEnabled({ FORGE_INGEST_PROJECTION: 'true' }), false)
  assert.equal(projectionWriterEnabled({ FORGE_INGEST_PROJECTION: '1' }), true)
})

test('langOf mirrors services/ingest projection.lang_of', () => {
  assert.deepEqual(langOf('Setback 3.0 m'), { lang: 'en', script: 'Latn' })
  assert.deepEqual(langOf('भवन की ऊँचाई 15 मीटर'), { lang: 'hi', script: 'Deva' })
  assert.deepEqual(langOf('भवन building height ऊँचाई limit'), { lang: 'mixed', script: 'mixed' })
  assert.deepEqual(langOf('12.5 | 70%'), { lang: 'und', script: 'Zyyy' })
})

test('index-core chunks get the projection payload of their registry document', () => {
  const out = projectChunks([row('a'), row('b')], doc, chunks, { collection: 'bylaws' })
  assert.equal(out.length, 2)
  assert.equal(out[0]!.docId, 'a')
  assert.equal(out[0]!.status, 'notified')
  assert.equal(out[1]!.lang, 'hi')
  assert.equal(out[0]!.chunkIndex, 0)
  assert.equal(out[0]!.collection, 'bylaws')
  assert.ok(typeof out[0]!.textHash === 'string')
})

test('a document not in the registry is refused, never written unstamped', () => {
  assert.throws(() => projectChunks([row('b')], doc, chunks), ProjectionInvariantError)
})

test('mergeProjected keeps the chunk identity and refuses a mismatch', () => {
  const pls = projectChunks([row('a')], doc, chunks)
  const merged = mergeProjected(doc, chunks, pls)
  assert.equal(merged[1]!.payload.docId, 'a')
  assert.equal(merged[1]!.text, chunks[1]!.text)
  assert.throws(() => mergeProjected(doc, chunks, pls.slice(0, 1)), /1 payloads for 2 chunks/)
  assert.throws(() => mergeProjected(doc, chunks, [pls[1]!, pls[0]!]), /chunk 0/)
})

test('registry hook caches the registry read and projects per file', async () => {
  let reads = 0
  const hook = registryProjectionHook(async () => { reads++; return [row('a')] }, 60_000)
  const one = await hook(doc, chunks)
  await hook(doc, chunks)
  assert.equal(reads, 1)
  assert.equal(one[0]!.docId, 'a')
})

test('sync payloads are the projection document payload; collapsed points keep their copy lists', () => {
  const rows = [row('a'), row('b', { status: 'superseded' })]
  const docs = projectionDocs(rows)
  const sync = syncPayloads(rows)
  assert.deepEqual(sync.get('a')!.full, documentPayload(docs.get('a')!))
  for (const k of COLLAPSED_ONLY_KEYS) assert.ok(!(k in sync.get('a')!.collapsed), k)
  assert.equal(sync.get('b')!.collapsed.status, 'superseded')
})
