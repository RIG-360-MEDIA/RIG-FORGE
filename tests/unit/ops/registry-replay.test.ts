// Plan ST0.11.05 TEST (tests/ops/registry-replay.test.ts; "4 of 4 tests") with fixture registry rows.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { changedRows, evaluateRegistryReplay, type CandidateItem, type ItemRun, type RegistryRow } from '../../../scripts/ops/registry/replay'

const doc = (id: string, state: string | null, extra: Partial<RegistryRow> = {}): RegistryRow => ({ id, jurisdictionState: state, edition: '2016-01-01|2016||fam1', status: 'notified', reviewStatus: 'approved', ...extra })
const prev = [doc('dUK', 'Uttarakhand'), doc('dUP', 'Uttar Pradesh'), doc('dLonely', 'Uttarakhand'), doc('dNBC', null)]
const items: CandidateItem[] = [
  { id: 'v1', split: 'BY-VAL', state: 'Uttarakhand', goldDocIds: ['dUK'], lastRetrieved: ['dUK', 'dNBC'] },
  { id: 'v2', split: 'BY-VAL', state: 'Uttarakhand', goldDocIds: ['dUK'], lastRetrieved: ['dUK'] },
  { id: 'v3', split: 'BY-VAL', state: 'Uttarakhand', goldDocIds: ['dUK'], lastRetrieved: ['dUK'] },
  { id: 'd1', split: 'BY-DEV', state: 'Uttar Pradesh', goldDocIds: ['dUP'], lastRetrieved: ['dUP'] },
]
const run = (id: string, reached: boolean, retrieved: string[], filterHarm = false): ItemRun => ({ id, reached, retrieved, filterHarm })
const before = { v1: run('v1', true, ['dUK']), v2: run('v2', true, ['dUK']), v3: run('v3', true, ['dUK']), d1: run('d1', true, ['dUP']) }
const stateOf = (rows: RegistryRow[]) => new Map(rows.map((r) => [r.id, r.jurisdictionState]))

test('a jurisdictionState change on a document cited by 3 BY-VAL items -> those items replayed, reach and cross-state reported', () => {
  const cur = [doc('dUK', 'Uttarakhand', { edition: '2021-01-01|2021||fam1' }), ...prev.slice(1)]
  const changes = changedRows(prev, cur)
  assert.deepEqual(changes.map((c) => [c.id, c.fields]), [['dUK', ['edition']]])
  const after = { v1: run('v1', true, ['dUK']), v2: run('v2', true, ['dUK']), v3: run('v3', false, ['dUK']) }
  const r = evaluateRegistryReplay({ changes, items, before, after, docState: stateOf(cur) })
  assert.equal(r.ran, true)
  assert.deepEqual(r.covered, ['v1', 'v2', 'v3'])
  assert.equal(r.reachBefore, 100)
  assert.ok(Math.abs(r.reachAfter! - 66.6667) < 0.01)
  assert.equal(r.crossState.length, 0)
  assert.equal(r.coverage, 1)
  assert.equal(r.failed, true, 'reach down 33 points')
})

test('a planted change that moves a document to another state -> cross-state citation 1, data-content false, AL-28', () => {
  const cur = [doc('dUK', 'Himachal Pradesh'), ...prev.slice(1)]
  const changes = changedRows(prev, cur)
  assert.deepEqual(changes[0]!.fields, ['jurisdictionState'])
  const after = { v1: run('v1', true, ['dUK']), v2: run('v2', true, []), v3: run('v3', true, []) }
  const r = evaluateRegistryReplay({ changes, items, before, after, docState: stateOf(cur) })
  assert.equal(r.crossState.length, 1)
  assert.deepEqual(r.crossState[0], { itemId: 'v1', docId: 'dUK', itemState: 'Uttarakhand', docState: 'Himachal Pradesh' })
  assert.equal(r.dataContent, false)
  assert.equal(r.failed, true)
})

test('a change on a document no item touches -> coverage below 100%, row "waits for the next gate", flag false, no AL-28', () => {
  const cur = prev.map((d) => (d.id === 'dLonely' ? { ...d, reviewStatus: 'proposed' } : d))
  const r = evaluateRegistryReplay({ changes: changedRows(prev, cur), items, before, after: {}, docState: stateOf(cur) })
  assert.deepEqual(r.uncoveredRows, ['dLonely'])
  assert.equal(r.coverage, 0)
  assert.equal(r.dataContent, false)
  assert.equal(r.failed, false)
  assert.ok(r.reasons.some((x) => /waits for the next gate/.test(x)))
})

test('no change -> no run', () => {
  const r = evaluateRegistryReplay({ changes: changedRows(prev, prev), items, before, after: {}, docState: stateOf(prev) })
  assert.equal(r.ran, false)
  assert.equal(r.dataContent, true)
})

test('added and removed rows are changes; filter harm up in a state group fails', () => {
  const cur = [...prev.filter((d) => d.id !== 'dUP'), doc('dNew', 'Uttar Pradesh')]
  const ch = changedRows(prev, cur)
  assert.deepEqual(ch.map((c) => [c.id, c.fields[0]]), [['dNew', 'added'], ['dUP', 'removed']])
  const r = evaluateRegistryReplay({ changes: ch, items, before, after: { d1: run('d1', true, ['dNew'], true) }, docState: stateOf(cur) })
  assert.deepEqual(r.filterHarm['Uttar Pradesh'], { before: 0, after: 1 })
  assert.equal(r.failed, true)
})
