// Plan ST1.03.01: fusion math (RRF k=60, DBSF), no score_threshold in any request.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { channelRequests, dbsf, fuseChannels, hybridQueryRequest, rrf } from '../../../lib/rag/v2/fusion'
import { rrfFuse } from '../../../lib/rag/hybrid'

test('RRF equals the hand computation and v1 rrfFuse with equal weights', () => {
  const lists = [['a', 'b', 'c'], ['b', 'd'], ['b', 'a']]
  const got = rrf(lists.map((ids) => ({ ids })), 60)
  assert.equal(got[0]!.id, 'b')
  assert.ok(Math.abs(got[0]!.score - (1 / 62 + 1 / 61 + 1 / 61)) < 1e-12)
  assert.ok(Math.abs(got.find((f) => f.id === 'a')!.score - (1 / 61 + 1 / 62)) < 1e-12)
  assert.deepEqual(got.map((f) => f.id), rrfFuse(lists, 60).map((f) => f.id))
})

test('weighted RRF: the unscoped list at weight 0.5 counts half', () => {
  const got = rrf([{ ids: ['x'], weight: 1 }, { ids: ['y'], weight: 0.5 }], 60)
  assert.deepEqual(got.map((f) => f.id), ['x', 'y'])
  assert.ok(Math.abs(got[1]!.score - 0.5 / 61) < 1e-12)
})

test('DBSF normalises each list by mean +/- 3 sd and sums', () => {
  const got = dbsf([{ ids: ['a', 'b', 'c'], scores: [0.9, 0.5, 0.1] }, { ids: ['c', 'b'], scores: [10, 9] }])
  // List 1: mean 0.5, sd 0.3266; list 2: mean 9.5, sd 0.5.
  const n1 = (v: number) => (v - (0.5 - 3 * 0.32660)) / (6 * 0.32660)
  const n2 = (v: number) => (v - (9.5 - 1.5)) / 3
  const c = got.find((f) => f.id === 'c')!
  assert.ok(Math.abs(c.score - (n1(0.1) + n2(10))) < 1e-3)
  assert.equal(got[0]!.id, 'c')
})

test('fuseChannels keeps per-channel scores on a candidate found by both', () => {
  const p = { organizationId: 'o', server: 's', path: '/a', fileName: 'a', chunkIndex: 0, text: 't' }
  const { order, byId } = fuseChannels('rrf', [{ pointId: '1', payload: p, dense: 0.8 }], [{ pointId: '1', payload: p, sparse: 3 }, { pointId: '2', payload: p, sparse: 2 }])
  assert.equal(order[0]!.id, '1')
  assert.deepEqual([byId.get('1')!.dense, byId.get('1')!.sparse], [0.8, 3])
})

test('requests carry the filter and the pool, never a score_threshold (the 0.82 floor is gone)', () => {
  const filter = { must: [{ key: 'organizationId', match: { value: 'o' } }] }
  const server = hybridQueryRequest({ dense: [1, 0], sparse: { indices: [1], values: [1] }, filter, pool: 150, fusion: 'rrf', denseVector: '', sparseVector: 'bm25' })
  const client = channelRequests({ dense: [1, 0], sparse: { indices: [1], values: [1] }, filter, pool: 150, denseVector: '', sparseVector: 'bm25' })
  const json = JSON.stringify([server, client])
  assert.ok(!json.includes('score_threshold'))
  assert.equal((server.prefetch as unknown[]).length, 2)
  assert.deepEqual(server.query, { fusion: 'rrf' })
  assert.equal(client.length, 2)
  assert.equal(client[1]!.using, 'bm25')
  for (const r of client) assert.equal(r.limit, 150)
  // An empty sparse vector sends the dense request only.
  assert.equal(channelRequests({ dense: [1], sparse: { indices: [], values: [] }, filter, pool: 10, denseVector: '', sparseVector: 'bm25' }).length, 1)
})
