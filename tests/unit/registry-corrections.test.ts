// Registry corrections (scripts/registry-review/apply-corrections.ts): what a correction may set.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { problemWith } from '../../scripts/registry-review/apply-corrections'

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
