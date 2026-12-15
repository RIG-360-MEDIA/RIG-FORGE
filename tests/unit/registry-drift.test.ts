// Drift checker (plan P2 ST2.04.02, AR2-07): recompute what each point's
// registry fields should be and count drifted and unstamped points.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { canonical, driftOf, exitCodeFor } from '../../lib/registry/drift'

const want = new Map<string, Record<string, unknown>>([
  ['d1', { docId: 'd1', status: 'notified', superseded: false, amendedByNames: ['GO 2022.pdf'] }],
  ['d2', { docId: 'd2', status: 'superseded', superseded: true, amendedByNames: [] }],
])
const keys = ['docId', 'status', 'superseded', 'amendedByNames']
const byDoc = (p: Record<string, unknown>) => (typeof p.docId === 'string' ? p.docId : null)

test('no drift: exit 0', () => {
  const r = driftOf([
    { id: 1, payload: { docId: 'd1', status: 'notified', superseded: false, amendedByNames: ['GO 2022.pdf'], text: 'x' } },
    { id: 2, payload: { docId: 'd2', status: 'superseded', superseded: true, amendedByNames: [] } },
  ], want, keys, byDoc)
  assert.deepEqual({ points: r.points, drifted: r.drifted, unstamped: r.unstamped }, { points: 2, drifted: 0, unstamped: 0 })
  assert.equal(exitCodeFor(r), 0)
})

test('1 changed field -> drift 1, exit non-zero, named by key', () => {
  const r = driftOf([
    { id: 1, payload: { docId: 'd1', status: 'unknown', superseded: false, amendedByNames: ['GO 2022.pdf'] } },
    { id: 2, payload: { docId: 'd2', status: 'superseded', superseded: true, amendedByNames: [] } },
  ], want, keys, byDoc)
  assert.equal(r.drifted, 1)
  assert.deepEqual(r.byKey, { status: 1 })
  assert.equal(r.samples[0]!.key, 'status')
  assert.notEqual(exitCodeFor(r), 0)
})

test('unstamped: a point with no docId, or stamped for a document the registry does not have', () => {
  const r = driftOf([
    { id: 1, payload: { text: 'no registry fields at all' } },
    { id: 2, payload: { docId: 'gone', status: 'notified' } },
  ], want, keys, byDoc)
  assert.equal(r.unstamped, 1)
  assert.equal(r.unknownDoc, 1)
  assert.notEqual(exitCodeFor(r), 0)
})

test('canonical compare: key order and missing-vs-null do not count as drift', () => {
  assert.equal(canonical({ b: 1, a: [1, { y: 2, x: null }] }), canonical({ a: [1, { x: undefined, y: 2 }], b: 1 }))
  const r = driftOf([{ id: 1, payload: { docId: 'd2', status: 'superseded', superseded: true } }],
    new Map([['d2', { docId: 'd2', status: 'superseded', superseded: true, amendedByNames: null }]]), keys, byDoc)
  assert.equal(r.drifted, 0)
})
