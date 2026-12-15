// One point per distinct text (plan P2 ST2.05.02): exact copies collapse
// into one point that lists every document and state holding the text; a BIS
// model text is marked, and only states whose own in-force document carries
// it count as having adopted it (a copy filed for reference does not).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { collapseCopies, project, projectionDocs, textHash, type RegistryRowV2 } from '../../lib/registry/projection'

const BIS = 'Parking: 1.5 equivalent car spaces per 100 sq m of built up area for hospitals.'

const row = (id: string, state: string | null, over: Partial<RegistryRowV2> = {}): RegistryRowV2 => ({
  id, server: 'WD', path: `/By_Laws/${state ?? 'BIS'}/${id}.pdf`, fileName: `${id}.pdf`, status: 'notified', familyId: null, supersedesId: null,
  amendsId: null, effectiveFrom: null, year: null, dateSource: null, reviewStatus: 'approved', jurisdictionState: state, jurisdictionCity: null,
  docType: 'model_regulation', workId: null, validFrom: null, validTo: null, instrumentKind: 'model', copyClusterId: null, approved: {}, ...over,
})

const unit = (i: number, text: string) => ({ chunkIndex: i, text, kind: 'text', page: 1, pageEnd: 1, clausePath: [], tableId: null, parentId: null, lang: 'en', script: 'Latn', quality: null })

function pointsFor(rows: RegistryRowV2[], texts: (id: string) => string[]) {
  const docs = projectionDocs(rows)
  return { docs, points: rows.flatMap((r) => project({ organizationId: 'trijya', server: r.server, path: r.path, fileName: r.fileName }, docs.get(r.id)!, texts(r.id).map((t, i) => unit(i, t)))) }
}

test('36 copies -> 1 point with 36 docIds and 36 states', () => {
  const rows = Array.from({ length: 36 }, (_, i) => row(`bis-${String(i).padStart(2, '0')}`, `State ${String(i).padStart(2, '0')}`))
  const { docs, points } = pointsFor(rows, () => [BIS])
  const out = collapseCopies(points, docs)
  assert.equal(out.length, 1)
  assert.equal((out[0]!.docIds as string[]).length, 36)
  assert.equal((out[0]!.states as string[]).length, 36)
  assert.equal(out[0]!.isModelCopy, true)
  assert.equal(out[0]!.copyClusterId, `cc-x-${textHash(BIS).slice(0, 32)}`)
  assert.deepEqual(out[0]!.adoptedBy, [], 'model copies filed in state folders are not adoption')
})

test('adoption: only a state whose own in-force document carries the text', () => {
  const rows = [
    row('bis', null),
    row('jk-ref', 'Jammu and Kashmir'),
    row('up-bylaws', 'Uttar Pradesh', { docType: 'bylaw', instrumentKind: 'principal' }),
    row('hr-draft', 'Haryana', { docType: 'bylaw', instrumentKind: 'principal', status: 'draft' }),
  ]
  const { docs, points } = pointsFor(rows, () => [BIS, 'Something else'])
  const out = collapseCopies(points, docs)
  const shared = out.find((p) => p.textHash === textHash(BIS))!
  assert.deepEqual(shared.docIds, ['bis', 'hr-draft', 'jk-ref', 'up-bylaws'])
  assert.deepEqual(shared.states, ['Haryana', 'Jammu and Kashmir', 'Uttar Pradesh'])
  assert.deepEqual(shared.adoptedBy, ['Uttar Pradesh'])
  assert.equal(shared.isModelCopy, true)
  // The representative is a document that is not a model text.
  assert.equal(shared.docId, 'up-bylaws')
  assert.equal(out.filter((p) => p.textHash === textHash('Something else')).length, 1)
  assert.equal(out.length, 2)
})

test('texts that differ are never collapsed; a single document passes through unchanged', () => {
  const rows = [row('a', 'UK', { docType: 'bylaw', instrumentKind: 'principal' }), row('b', 'UP', { docType: 'bylaw', instrumentKind: 'principal' })]
  const { docs, points } = pointsFor(rows, (id) => [id === 'a' ? BIS : BIS.replace('1.5', '2.0')])
  const out = collapseCopies(points, docs)
  assert.equal(out.length, 2)
  assert.deepEqual(out.map((p) => p.docIds), [['a'], ['b']])
  assert.deepEqual(out[0]!.adoptedBy, ['UK'])
  assert.equal(out[0]!.isModelCopy, false)
})
