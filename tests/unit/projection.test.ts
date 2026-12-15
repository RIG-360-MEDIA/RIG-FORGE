// Projection builder (plan P2 ST2.04.01, AR2-06): every index payload is
// built by one function from the registry. Invariants: docId, status, lang
// and textHash on every point; keys exactly the contract; status never
// defaulted; the context prefix only from approved fields.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  PROJECTION_KEYS, ProjectionInvariantError, contextPrefix, normaliseText, project, projectionDocs, textHash,
  type ProjectionBase, type ProjectionUnit, type RegistryRowV2,
} from '../../lib/registry/projection'

const base: ProjectionBase = {
  organizationId: 'trijya', server: 'WD', path: '/By_Laws/UK/UK Bye-laws 2016.pdf', fileName: 'UK Bye-laws 2016.pdf',
  build: { sha256: 'abc', parserVersion: 'p1', chunker: 'c1', collection: 'bylaws__e5__struct2__20261215', ingestedAt: '2026-12-15T00:00:00Z' },
}

const row = (id: string, over: Partial<RegistryRowV2> = {}): RegistryRowV2 => ({
  id, server: 'WD', path: `/By_Laws/UK/${id}.pdf`, fileName: `${id}.pdf`, status: 'notified', familyId: null, supersedesId: null, amendsId: null,
  effectiveFrom: null, year: null, dateSource: null, reviewStatus: 'approved', jurisdictionState: 'Uttarakhand', jurisdictionCity: null, docType: 'bylaw',
  workId: `w-${id}`, validFrom: null, validTo: null, instrumentKind: 'principal', copyClusterId: null, approved: {},
  ...over,
})

const unit = (i: number, over: Partial<ProjectionUnit> = {}): ProjectionUnit => ({
  chunkIndex: i, text: `Clause ${i} text`, kind: 'text', page: 3, pageEnd: 3, clausePath: ['Chapter 3', '3.4'], tableId: null, parentId: null,
  lang: 'en', script: 'Latn', quality: null, ...over,
})

test('text hash: NFKC, whitespace collapsed; same vector as services/ingest (near_dup.py)', () => {
  assert.equal(normaliseText('  Setback  3.0\tm\n'), 'Setback 3.0 m')
  assert.equal(textHash('  Setback  3.0\tm\n'), '8cfcb28ad41d7caaa72f2abe4db0e308ec1b0b9ab2631ca79d9cc2862bd2f765')
  // Devanagari: precomposed QA and KA + NUKTA hash the same.
  assert.equal(textHash('क़'), textHash('क़'))
})

test('builds all required fields: document with lineage', () => {
  const rows = [
    row('e2008', { familyId: 'fam-1', status: 'superseded', effectiveFrom: '2008-04-01', workId: 'w-1', validFrom: '2008-04-01', validTo: '2016-07-01' }),
    row('e2016', { familyId: 'fam-1', status: 'notified', effectiveFrom: '2016-07-01', supersedesId: 'e2008', workId: 'w-1', validFrom: '2016-07-01' }),
  ]
  const docs = projectionDocs(rows)
  const pts = project({ ...base, path: rows[1]!.path, fileName: rows[1]!.fileName }, docs.get('e2016')!, [unit(0), unit(1)])
  assert.equal(pts.length, 2)
  for (const p of pts) assert.deepEqual(Object.keys(p).sort(), [...PROJECTION_KEYS].sort(), 'payload keys exactly match the contract')
  const p = pts[0]!
  assert.equal(p.docId, 'e2016')
  assert.equal(p.workId, 'w-1')
  assert.equal(p.familyId, 'fam-1')
  assert.equal(p.status, 'notified')
  assert.equal(p.latestInFamily, true)
  assert.equal(p.validFrom, '2016-07-01')
  assert.equal(p.validTo, null)
  assert.deepEqual(p.docIds, ['e2016'])
  assert.deepEqual(p.states, ['Uttarakhand'])
  assert.equal(p.page, 3)
  assert.deepEqual(p.clausePath, ['Chapter 3', '3.4'])
  assert.equal(p.textHash, textHash('Clause 0 text'))
  const old = project({ ...base, path: rows[0]!.path }, docs.get('e2008')!, [unit(0)])[0]!
  assert.equal(old.superseded, true)
  assert.equal(old.latestInFamily, false)
  assert.equal(old.validTo, '2016-07-01')
})

test('document without lineage; table row carries its parent', () => {
  const docs = projectionDocs([row('alone', { workId: null })])
  const [t, r] = project(base, docs.get('alone')!, [
    unit(0, { kind: 'table', tableId: 't1', text: 'Plot | Coverage\n501-1000 | 70%' }),
    unit(1, { kind: 'table_row', tableId: 't1', parentId: 't1', text: 'Plot: 501-1000 square metre; Coverage: 70%', rowIndex: 0, rowText: '501-1000 70%' }),
  ])
  assert.equal(t!.familyId, 'alone', 'no family: own id, as the v1 payload')
  assert.equal(t!.workId, null)
  assert.equal(r!.kind, 'table_row')
  assert.equal(r!.parentId, 't1')
  assert.equal(r!.rowText, '501-1000 70%')
})

test('status is never defaulted to "notified"', () => {
  const docs = projectionDocs([row('u', { status: 'unknown' })])
  assert.equal(project(base, docs.get('u')!, [unit(0)])[0]!.status, 'unknown')
  const broken = { ...docs.get('u')!, payload: { ...docs.get('u')!.payload, status: '' } }
  assert.throws(() => project(base, broken, [unit(0)]), ProjectionInvariantError)
})

test('invariants: missing docId, lang or text aborts; 0 units aborts', () => {
  const d = projectionDocs([row('x')]).get('x')!
  assert.throws(() => project(base, { ...d, payload: { ...d.payload, docId: '' } }, [unit(0)]), ProjectionInvariantError)
  assert.throws(() => project(base, d, [unit(0, { lang: '' })]), ProjectionInvariantError)
  assert.throws(() => project(base, d, [unit(0, { text: '   ' })]), ProjectionInvariantError)
  assert.throws(() => project(base, d, []), /0 units/)
  // A 1-unit document is fine.
  assert.equal(project(base, d, [unit(0)]).length, 1)
})

test('context prefix: approved fields only, never a raw extracted title', () => {
  const unapproved = projectionDocs([row('a', { approved: {} })]).get('a')!
  assert.equal(contextPrefix(unapproved, ['Chapter 3', '3.4']), '[Chapter 3 > 3.4]')
  const approved = projectionDocs([row('b', { approved: { titleEn: 'Uttarakhand Building Bye-laws', jurisdictionState: 'Uttarakhand', instrumentKind: 'principal', year: 2016 } })]).get('b')!
  assert.equal(contextPrefix(approved, ['Chapter 3']), '[Uttarakhand Building Bye-laws | Uttarakhand | principal | 2016 | Chapter 3]')
  // The registry title (garbled Hindi, never reviewed) does not leak into the prefix.
  const garbled = projectionDocs([row('c', { approved: {} })]).get('c')!
  assert.ok(!String(project(base, garbled, [unit(0)])[0]!.contextPrefix).includes('ÁÈ'))
})

test('the Python bridge reads the same contract', () => {
  const contract = JSON.parse(readFileSync('lib/registry/projection-contract.json', 'utf8')) as { keys: string[]; required: string[] }
  assert.deepEqual(contract.keys, [...PROJECTION_KEYS])
  assert.deepEqual(contract.required, ['docId', 'status', 'lang', 'textHash'])
})
