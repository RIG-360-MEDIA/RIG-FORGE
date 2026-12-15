// Plan P6 ST6.06: NAS hybrid search keeps the access filter in both channels,
// re-checks every hit, fails closed, and ranks with RRF, rerank and boosts.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { folderKeys, nasAclFilter, type QdrantFilter } from '../../lib/nas/acl-filter'
import type { FolderPolicy, Principal } from '../../lib/nas/folder-policy'
import {
  nasRetrievalV2Enabled, rerankInput, rrfFuse, searchNas, wantsLatest,
  type ChannelHit, type NasPayload, type NasSearchDeps,
} from '../../lib/nas/hybrid-search'

const POLICIES: FolderPolicy[] = [{
  id: 'hr', server: null, pathPrefix: '/HR', allowRoles: ['ADMIN'], allowUserIds: [], denyRoles: [], denyUserIds: [], isActive: true,
}]
const EMP: Principal = { userId: 'u1', role: 'EMPLOYEE', organizationId: 'trijya' }

function hit(id: string, path: string, extra: Partial<NasPayload> = {}, server = 'nas1'): ChannelHit {
  return { id, score: 1, payload: { organizationId: 'trijya', server, path, text: `text of ${id}`, acl_folders: folderKeys(server, path), ...extra } }
}

function deps(dense: ChannelHit[], sparse: ChannelHit[], over: Partial<NasSearchDeps> = {}) {
  const seen: { dense?: QdrantFilter; sparse?: QdrantFilter; rerankInputs?: string[] } = {}
  const d: NasSearchDeps = {
    async dense(_q, f) { seen.dense = f; return dense },
    async sparse(_q, f) { seen.sparse = f; return sparse },
    async rerank(_q, inputs) { seen.rerankInputs = inputs; return null },
    ...over,
  }
  return { d, seen }
}

test('both channels get the same access filter', async () => {
  const { d, seen } = deps([hit('a', '/Projects/a.pdf')], [hit('b', '/Projects/b.pdf')])
  await searchNas(d, { organizationId: 'trijya', query: 'plan', policies: POLICIES, principal: EMP })
  const want = nasAclFilter('trijya', POLICIES, EMP)
  assert.deepEqual(seen.dense, want)
  assert.deepEqual(seen.sparse, want)
})

test('a hit the filter should have stopped is dropped and counted (index/policy drift)', async () => {
  const leaked = hit('x', '/HR/salaries.pdf')
  const noKeys = hit('y', '/Projects/y.pdf', { acl_folders: [] })
  const { d } = deps([hit('a', '/Projects/a.pdf'), leaked], [noKeys])
  const r = await searchNas(d, { organizationId: 'trijya', query: 'salary', policies: POLICIES, principal: EMP })
  assert.deepEqual(r.hits.map((h) => h.id), ['a'])
  assert.equal(r.filterLeaks, 2)
})

test('identity documents are refused by the post-check even if indexed', async () => {
  const { d } = deps([hit('id', '/Scans/aadhaar card.pdf')], [])
  const r = await searchNas(d, { organizationId: 'trijya', query: 'card', policies: [], principal: EMP })
  assert.equal(r.hits.length, 0)
})

test('fails closed: no principal (deactivated) or a search error returns nothing', async () => {
  let called = false
  const { d } = deps([hit('a', '/Projects/a.pdf')], [], { async dense() { called = true; return [] } })
  const r = await searchNas(d, { organizationId: 'trijya', query: 'x', policies: POLICIES, principal: null })
  assert.deepEqual(r.hits, [])
  assert.equal(called, false)
  const { d: broken } = deps([], [], { async sparse() { throw new Error('qdrant down') } })
  const r2 = await searchNas(broken, { organizationId: 'trijya', query: 'x', policies: POLICIES, principal: EMP })
  assert.deepEqual(r2.hits, [])
  assert.match(r2.refused ?? '', /search failed/)
})

test('copies listed on a merged point are shown only where the user may read', async () => {
  const merged = hit('m', '/Projects/m.pdf', { copies: [{ server: 'nas2', path: '/Backup/m.pdf' }, { server: 'nas1', path: '/HR/m.pdf' }] })
  const { d } = deps([merged], [])
  const r = await searchNas(d, { organizationId: 'trijya', query: 'm', policies: POLICIES, principal: EMP })
  assert.deepEqual(r.hits[0]!.payload.copies, [{ server: 'nas2', path: '/Backup/m.pdf' }])
})

test('RRF fuses both channels; a document in both ranks first', () => {
  const fused = rrfFuse([[hit('a', '/a'), hit('b', '/b')], [hit('b', '/b'), hit('c', '/c')]])
  const order = [...fused.entries()].sort((x, y) => y[1].rrf - x[1].rrf).map(([id]) => id)
  assert.equal(order[0], 'b')
  assert.equal(fused.size, 3)
})

test('reranker input carries title, doc type, project and page', async () => {
  const p: NasPayload = { server: 's', path: '/P/A-101.pdf', fileName: 'A-101.pdf', text: 'GROUND FLOOR PLAN', doc_type: 'drawing',
    project_id: 'TRJ-2019-014', page: 2, pageEnd: 3 }
  assert.equal(rerankInput(p), 'A-101.pdf | drawing | TRJ-2019-014 | pages 2-3\nGROUND FLOOR PLAN')
  const { d, seen } = deps([hit('a', '/Projects/a.pdf', { doc_type: 'letter' })], [])
  await searchNas(d, { organizationId: 'trijya', query: 'x', policies: POLICIES, principal: EMP })
  assert.match(seen.rerankInputs![0]!, /a\.pdf \| letter/)
})

test('"latest" questions prefer the latest revision; project boost applies only on a match', async () => {
  const old = hit('r1', '/Projects/A-102 R1.pdf', { drawing_no: 'A-102', revision: 'R1', is_latest_revision: false })
  const cur = hit('r3', '/Projects/A-102 R3.pdf', { drawing_no: 'A-102', revision: 'R3', is_latest_revision: true })
  const { d } = deps([old, cur], [old, cur])
  const r = await searchNas(d, { organizationId: 'trijya', query: 'latest first floor plan A-102', policies: POLICIES, principal: EMP })
  assert.equal(r.hits[0]!.id, 'r3')
  assert.ok(wantsLatest('नवीनतम नक्शा'))
  assert.ok(!wantsLatest('first floor plan'))
  const p1 = hit('p1', '/Projects/x.pdf', { project_id: 'TRJ-1' })
  const p2 = hit('p2', '/Projects/y.pdf', { project_id: 'TRJ-2' })
  const { d: d2 } = deps([p1, p2], [p1, p2])
  const r2 = await searchNas(d2, { organizationId: 'trijya', query: 'x', policies: POLICIES, principal: EMP, intent: { projectId: 'TRJ-2' } })
  assert.equal(r2.hits[0]!.id, 'p2')
})

test('NAS_RETRIEVAL_V2 is off unless set to 1', () => {
  assert.equal(nasRetrievalV2Enabled({}), false)
  assert.equal(nasRetrievalV2Enabled({ NAS_RETRIEVAL_V2: '1' }), true)
})
