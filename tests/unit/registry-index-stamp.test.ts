import assert from 'node:assert/strict'
import { test } from 'node:test'

import { indexStampEnabled, normalizeRegistryRows, stampAfterIndex, stampFor, type DbRegistryRow, type StampDeps } from '../../lib/registry/index-stamp'

const db = (o: Partial<DbRegistryRow> & { id: string; path: string }): DbRegistryRow => ({
  server: 'nas', fileName: o.path.split('/').pop()!, status: 'in_force', familyId: null, supersedesId: null, amendsId: null,
  effectiveFrom: null, year: 2020, dateSource: 'title_page', reviewStatus: 'approved', evidence: null,
  jurisdictionState: 'Uttarakhand', jurisdictionCity: null, docType: 'bylaws', ...o,
})
const key = { organizationId: 'trijya', server: 'nas', path: '/a/one.pdf' }

test('flag is OFF unless exactly 1/true', () => {
  assert.equal(indexStampEnabled({}), false)
  assert.equal(indexStampEnabled({ RAG_INDEX_STAMP_REGISTRY: '0' }), false)
  assert.equal(indexStampEnabled({ RAG_INDEX_STAMP_REGISTRY: '1' }), true)
  assert.equal(indexStampEnabled({ RAG_INDEX_STAMP_REGISTRY: 'true' }), true)
})

test('normalizeRegistryRows reads copyOf from evidence and drops dangling links', () => {
  const rows = normalizeRegistryRows([
    db({ id: 'a', path: '/a/one.pdf' }),
    db({ id: 'b', path: '/a/two.pdf', supersedesId: 'gone', evidence: { review: { duplicateOf: '/a/one.pdf' } } }),
    db({ id: 'c', path: '/a/three.pdf', evidence: { review: { duplicateOf: '/missing.pdf' } } }),
  ])
  assert.equal(rows[1]!.duplicateOfPath, '/a/one.pdf')
  assert.equal(rows[1]!.supersedesId, null)
  assert.equal(rows[2]!.duplicateOfPath, null)
})

test('stampFor gives the same fields as the sync payload; null when absent', () => {
  const rows = normalizeRegistryRows([db({ id: 'a', path: '/a/one.pdf' }), db({ id: 'b', path: '/a/two.pdf' })])
  const p = stampFor(rows, key)!
  assert.equal(p.docId, 'a')
  assert.equal(p.jurisdictionState, 'Uttarakhand')
  assert.equal(p.docType, 'bylaws')
  assert.equal(stampFor(rows, { ...key, path: '/nope.pdf' }), null)
})

function deps(over: Partial<StampDeps> = {}): StampDeps & { written: Array<Record<string, unknown>>; warns: string[] } {
  const written: Array<Record<string, unknown>> = []
  const warns: string[] = []
  return {
    written, warns,
    env: { RAG_INDEX_STAMP_REGISTRY: '1' },
    loadRows: async () => [db({ id: 'a', path: '/a/one.pdf' })],
    countPassages: async () => 1,
    writePayload: async (_k, payload) => { written.push(payload) },
    warn: (m) => warns.push(m),
    ...over,
  }
}

test('flag off: nothing read, nothing written', async () => {
  const d = deps({ env: {}, loadRows: async () => { throw new Error('must not be called') } })
  assert.deepEqual(await stampAfterIndex(key, d), { status: 'disabled' })
  assert.equal(d.written.length, 0)
})

test('stands aside when the P2 projection is the writer (FORGE_INGEST_PROJECTION=1)', async () => {
  const d = deps({ env: { RAG_INDEX_STAMP_REGISTRY: '1', FORGE_INGEST_PROJECTION: '1' } })
  assert.deepEqual(await stampAfterIndex(key, d), { status: 'disabled' })
  assert.equal(d.written.length, 0)
})

test('flag on: registry fields are written after a (re)index', async () => {
  const d = deps()
  const r = await stampAfterIndex(key, d)
  assert.equal(r.status, 'stamped')
  assert.equal(d.written.length, 1)
  assert.equal(d.written[0]!.docId, 'a')
  assert.equal(d.warns.length, 0)
})

test('registry unreachable: no write, loud warning, never throws', async () => {
  const d = deps({ loadRows: async () => { throw new Error('connect ECONNREFUSED') } })
  const r = await stampAfterIndex(key, d)
  assert.equal(r.status, 'registry_unreachable')
  assert.equal(d.written.length, 0)
  assert.match(d.warns[0]!, /WITHOUT registry fields/)
})

test('document not in registry or not approved: warned, not stamped', async () => {
  const d1 = deps({ loadRows: async () => [] })
  assert.equal((await stampAfterIndex(key, d1)).status, 'not_in_registry')
  assert.match(d1.warns[0]!, /not in the registry/)
  const d2 = deps({ loadRows: async () => [db({ id: 'a', path: '/a/one.pdf', reviewStatus: 'proposed' })] })
  assert.equal((await stampAfterIndex(key, d2)).status, 'not_approved')
  assert.equal(d2.written.length, 0)
})

test('write failure is reported, not thrown', async () => {
  const d = deps({ writePayload: async () => { throw new Error('qdrant down') } })
  const r = await stampAfterIndex(key, d)
  assert.equal(r.status, 'write_failed')
  assert.match(d.warns[0]!, /WITHOUT registry fields/)
})

test('copy group: the head is chosen by indexed passages, as the sync job does', async () => {
  const rows = [
    db({ id: 'a', path: '/a/one.pdf' }),
    db({ id: 'b', path: '/a/two.pdf', evidence: { review: { duplicateOf: '/a/one.pdf' } } }),
  ]
  // two.pdf is indexed in full, one.pdf only in part: two.pdf stands for the group, so one.pdf is the copy.
  const d = deps({ loadRows: async () => rows, countPassages: async (k) => (k.path === '/a/two.pdf' ? 100 : 10) })
  await stampAfterIndex(key, d)
  assert.equal(d.written[0]!.copyOf, 'b')
})
