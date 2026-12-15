// Versioned collection build (plan P2 S2.07, ST2.06.05): a candidate
// bylaws__<embedder>__struct2__<date> is built from the projected points, one
// point per distinct text (copy clusters), payload indexes before any point,
// and a build report that fails on a point without docId (TH-13(a)).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { planBuild, BUILD_PAYLOAD_INDEXES, checkCandidateName } from '../../lib/registry/collection-build'
import { project, projectionDocs, type RegistryRowV2 } from '../../lib/registry/projection'

const row = (id: string, state: string, over: Partial<RegistryRowV2> = {}): RegistryRowV2 => ({
  id, server: 'WD', path: `/By_Laws/${state}/${id}.pdf`, fileName: `${id}.pdf`, status: 'notified', familyId: null, supersedesId: null, amendsId: null,
  effectiveFrom: null, year: null, dateSource: null, reviewStatus: 'approved', jurisdictionState: state, jurisdictionCity: null, docType: 'model_regulation',
  workId: null, validFrom: null, validTo: null, instrumentKind: 'model', copyClusterId: null, approved: {}, ...over,
})
const unit = (i: number, text: string) => ({ chunkIndex: i, text, kind: 'text', page: i + 1, pageEnd: i + 1, clausePath: ['page:1/para:1'], tableId: null, parentId: null, lang: 'en', script: 'Latn', quality: null })

test('candidate names: versioned only, never the alias or a live name', () => {
  assert.doesNotThrow(() => checkCandidateName('bylaws__e5__struct2__20261215'))
  for (const bad of ['bylaws_live', 'trijya_bylaws_e5', 'bylaws__e5__struct2__', 'bylaws__e5__struct2__2026121']) assert.throws(() => checkCandidateName(bad), /candidate/)
})

test('36 copies collapse to one point; unique text stays; report counts', () => {
  const rows = Array.from({ length: 36 }, (_, i) => row(`bis-${String(i).padStart(2, '0')}`, `State ${String(i).padStart(2, '0')}`))
  const docs = projectionDocs(rows)
  const points = rows.flatMap((r, k) => project({ organizationId: 'trijya', server: 'WD', path: r.path, fileName: r.fileName }, docs.get(r.id)!,
    [unit(0, `Cover of ${r.id}`), unit(1, 'Parking: 1.5 ECS per 100 sq m for hospitals.')]).map((payload, j) => ({ id: `${k}-${j}`, payload })))
  const plan = planBuild(points, docs)
  assert.equal(plan.points.length, 37)
  const shared = plan.points.find((p) => (p.payload.docIds as string[]).length === 36)!
  assert.equal((shared.payload.states as string[]).length, 36)
  assert.equal(plan.report.sourcePoints, 72)
  assert.equal(plan.report.collapsedAway, 35)
  assert.equal(plan.report.pointsWithoutDocId, 0)
  assert.equal(plan.report.docIdCoverage, 1)
  assert.equal(plan.report.documents, 36)
})

test('a point without docId fails the build (TH-13(a))', () => {
  const docs = projectionDocs([row('a', 'Goa')])
  const p = project({ organizationId: 'trijya', server: 'WD', path: '/x.pdf', fileName: 'x.pdf' }, docs.get('a')!, [unit(0, 'text one')])[0]!
  assert.throws(() => planBuild([{ id: 1, payload: { ...p, docId: null } }], docs), /without docId/)
})

test('payload indexes cover the filters search and the drift check use', () => {
  for (const k of ['organizationId', 'path', 'chunkIndex', 'docId', 'states', 'docIds', 'textHash', 'parentId', 'tableId', 'kind', 'quality', 'lang']) {
    assert.ok(k in BUILD_PAYLOAD_INDEXES, k)
  }
})
