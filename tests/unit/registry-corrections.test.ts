// Registry corrections (scripts/registry-review/apply-corrections.ts): what a correction may set.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { duplicateOfPath, planChange, problemWith, withNote } from '../../scripts/registry-review/apply-corrections'

const base = { id: 'a', path: '/x/a.pdf', fileName: 'a.pdf', note: 'holds the 2015 edition', set: { status: 'superseded' }, evidence: { status: 'p1: "...(संशोधन, 2015)..."' } }

test('a correction needs a note, an evidence quote per field, known fields and statuses, and approved link targets', () => {
  const ok = new Set(['a', 'b'])
  assert.equal(problemWith(base, ok), null)
  assert.match(problemWith({ ...base, note: ' ' }, ok)!, /required/)
  assert.match(problemWith({ ...base, set: {} }, ok)!, /nothing/)
  assert.match(problemWith({ ...base, set: { reviewStatus: 'approved' } as never }, ok)!, /cannot be corrected/)
  assert.match(problemWith({ ...base, set: { status: 'superseded', familyId: 'f' }, evidence: { status: 'q' } }, ok)!, /evidence/)
  assert.match(problemWith({ ...base, set: { status: 'gone' }, evidence: { status: 'q' } }, ok)!, /not a registry status/)
  assert.match(problemWith({ ...base, set: { amendsId: 'zz' }, evidence: { amendsId: 'q' } }, ok)!, /not approved/)
  assert.match(problemWith({ ...base, set: { supersedesId: 'a' }, evidence: { supersedesId: 'q' } }, ok)!, /itself/)
  assert.equal(problemWith({ ...base, set: { jurisdictionCity: 'Greater Noida' }, evidence: { jurisdictionCity: 'folder Greater Noida; title' } }, ok), null)
})

test('9 Dec fields: model status, dates, sha256 and the copy link are checked', () => {
  const ok = new Set(['a', 'b'])
  const paths = new Set(['/x/a.pdf', '/x/b.pdf'])
  const c = (set: Record<string, unknown>) => ({ ...base, set, evidence: Object.fromEntries(Object.keys(set).map((k) => [k, 'q'])) }) as never
  assert.equal(problemWith(c({ status: 'model' }), ok, paths), null)
  assert.equal(problemWith(c({ gazetteDate: '2019-02-25', notificationNo: 'No. 1', title: 'T' }), ok, paths), null)
  assert.match(problemWith(c({ gazetteDate: '25.02.2019' }), ok, paths)!, /YYYY-MM-DD/)
  assert.match(problemWith(c({ dateSource: 'guess' }), ok, paths)!, /not a date source/)
  assert.equal(problemWith(c({ sha256: 'a'.repeat(64) }), ok, paths), null)
  assert.match(problemWith(c({ sha256: 'ABC' }), ok, paths)!, /64 lowercase hex/)
  assert.equal(problemWith(c({ duplicateOf: '/x/b.pdf' }), ok, paths), null)
  assert.equal(problemWith(c({ duplicateOf: null }), ok, paths), null, 'null removes a wrong copy link')
  assert.match(problemWith(c({ duplicateOf: '/x/a.pdf' }), ok, paths)!, /itself/)
  assert.match(problemWith(c({ duplicateOf: '/x/none.pdf' }), ok, paths)!, /not an approved row/)
})

test('planChange: only differing fields; dates by day; the copy link lives in evidence.review', () => {
  const row = { status: 'unknown', gazetteDate: new Date('2019-02-25T00:00:00Z'), sha256: null, evidence: { review: { duplicateOf: '/x/b.pdf', quotes: { t: 1 } }, status: 's' } }
  const p = planChange(row, { status: 'model', gazetteDate: '2019-02-25', sha256: 'f'.repeat(64), duplicateOf: null })
  assert.deepEqual(Object.keys(p.change).sort(), ['duplicateOf', 'sha256', 'status'])
  assert.deepEqual(p.change.duplicateOf, ['/x/b.pdf', null])
  assert.equal('duplicateOf' in p.data, false, 'not a column')
  assert.deepEqual(p.evidence, { review: { duplicateOf: null, quotes: { t: 1 } }, status: 's' })
  assert.equal(duplicateOfPath(row.evidence), '/x/b.pdf')
  const same = planChange(row, { duplicateOf: '/x/b.pdf', status: 'unknown' })
  assert.deepEqual(same.change, {})
})

test('withNote keeps the new line when the note is too long', () => {
  assert.equal(withNote(null, 'x'), ' | x')
  const long = withNote('a'.repeat(3000), 'NEW LINE', 100)
  assert.equal(long.length, 100)
  assert.ok(long.endsWith('NEW LINE') && long.startsWith('... '))
})

test('a confirmation changes no field but needs a note', () => {
  const ok = new Set(['a'])
  assert.equal(problemWith({ ...base, set: {}, evidence: {}, confirm: true } as never, ok), null)
  assert.match(problemWith({ ...base, set: {}, evidence: {}, confirm: true, note: '' } as never, ok)!, /required/)
})
