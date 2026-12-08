// scripts/ops/copy-registry-to-prod.ts: what stops the sandbox -> production registry copy.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { copyProblems } from '../../scripts/ops/copy-registry-to-prod'

const doc = (id: string, over: Record<string, unknown> = {}) => ({
  id, organizationId: 'trijya', collection: 'bylaws', server: 'WD', path: `/b/${id}.pdf`, fileName: `${id}.pdf`, reviewStatus: 'approved',
  supersedesId: null, amendsId: null, inheritsFromId: null, ...over,
}) as never

test('copy: only approved bylaws rows from dev_perm into public, with every link inside the copy and no path clash', () => {
  assert.deepEqual(copyProblems([doc('a'), doc('b', { supersedesId: 'a' })], [], 'dev_perm', 'public'), [])
  assert.match(copyProblems([doc('a')], [], 'public', 'public').join(), /source schema/)
  assert.match(copyProblems([doc('a')], [], 'dev_perm', 'dev_perm').join(), /target schema/)
  assert.match(copyProblems([doc('a', { reviewStatus: 'proposed' })], [], 'dev_perm', 'public').join(), /not an approved/)
  assert.match(copyProblems([doc('a', { collection: 'nas' })], [], 'dev_perm', 'public').join(), /not an approved/)
  assert.match(copyProblems([doc('b', { amendsId: 'zz' })], [], 'dev_perm', 'public').join(), /amendsId points at a row not copied/)
  assert.match(copyProblems([doc('a')], ['a.pdf'], 'dev_perm', 'public').join(), /another id/)
})
