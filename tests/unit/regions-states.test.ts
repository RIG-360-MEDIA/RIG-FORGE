// Scope by states[] (plan P2 ST2.05.02 HOW b, behind FORGE_INGEST_PROJECTION):
// one point per distinct text keeps ONE document's path, so a state's search
// must reach a collapsed point by its states[] list, not by folder or path.
// Regression: nor-jk-fact-model-hospital-parking (the J&K BIS copy was
// removed by the folder scope; scope 0 paths, answer "not found").
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { inStateScope, scopeConditions, stateScopeFromEntries, statesScopeEnabled, type DocumentEntry } from '../../lib/rag/regions'

const JK = 'Jammu and Kashmir'
const entries: DocumentEntry[] = [
  { path: '/By_Laws/J&K/BIS SP 73 2023 JK.pdf', states: [JK], isModelCopy: true },
  { path: '/By_Laws/J&K/JK Building Bye-laws 2021.pdf', states: [JK], isModelCopy: false },
  { path: '/By_Laws/UTTAR PRADESH/BIS SP 73 2023 UP.pdf', states: ['Uttar Pradesh'], isModelCopy: true },
  { path: '/By_Laws/UTTAR PRADESH/UP Bylaws 2008.pdf', states: ['Uttar Pradesh'], isModelCopy: false },
  { path: '/By_Laws/NBC 2016.pdf', states: [], isModelCopy: false },
]

test('flag: off unless FORGE_INGEST_PROJECTION=1', () => {
  assert.equal(statesScopeEnabled({}), false)
  assert.equal(statesScopeEnabled({ FORGE_INGEST_PROJECTION: '1' }), true)
})

test('state scope from states[]: the state documents incl. its BIS copy; own law preferred', () => {
  const s = stateScopeFromEntries(entries, JK)
  assert.deepEqual(s.paths, ['/By_Laws/J&K/BIS SP 73 2023 JK.pdf', '/By_Laws/J&K/JK Building Bye-laws 2021.pdf'])
  assert.deepEqual([...s.preferred], ['/By_Laws/J&K/JK Building Bye-laws 2021.pdf'])
  assert.deepEqual(s.states, [JK])
})

test('J&K question reaches the J&K BIS copy collapsed under another state path', () => {
  const s = stateScopeFromEntries(entries, JK)
  const collapsed = { path: '/By_Laws/UTTAR PRADESH/BIS SP 73 2023 UP.pdf', docIds: ['jk', 'up', 'hp'], states: ['Himachal Pradesh', JK, 'Uttar Pradesh'] }
  assert.equal(inStateScope(collapsed, s), true)
})

test('another state single-document point stays out', () => {
  const s = stateScopeFromEntries(entries, JK)
  assert.equal(inStateScope({ path: '/By_Laws/UTTAR PRADESH/UP Bylaws 2008.pdf', docIds: ['up'], states: ['Uttar Pradesh'] }, s), false)
  // a single-document point does not enter through states[] alone (registry narrowing by path still holds)
  assert.equal(inStateScope({ path: '/By_Laws/J&K/old.pdf', docIds: ['old'], states: [JK] }, s), false)
  assert.equal(inStateScope({ path: '/By_Laws/J&K/JK Building Bye-laws 2021.pdf', docIds: ['jk2021'], states: [JK] }, s), true)
})

test('Qdrant conditions: without states exactly the path filter of today', () => {
  assert.deepEqual(scopeConditions(['/a.pdf']), [{ key: 'path', match: { any: ['/a.pdf'] } }])
  assert.deepEqual(scopeConditions(undefined), [])
})

test('Qdrant conditions: with states a collapsed point enters by states[]', () => {
  assert.deepEqual(scopeConditions(['/a.pdf'], [JK]), [{ should: [
    { key: 'path', match: { any: ['/a.pdf'] } },
    { must: [{ key: 'states', match: { any: [JK] } }, { key: 'docIds', values_count: { gte: 2 } }] },
  ] }])
  // no paths but a state: still searchable through collapsed points
  assert.deepEqual(scopeConditions([], [JK]), [{ should: [
    { must: [{ key: 'states', match: { any: [JK] } }, { key: 'docIds', values_count: { gte: 2 } }] },
  ] }])
})
