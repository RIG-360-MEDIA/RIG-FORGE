// Plan ST1.03.03 / RT2-16: a state tag is verified only by a source span or a human (non-bulk) review.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { stateTagVerified } from '../../lib/registry/state-verification'

const folder = { evidence: { jurisdictionState: 'folder or city in the path' }, history: [] }

test('a folder-derived tag is not verified, even when the row is approved', () => {
  assert.equal(stateTagVerified({ ...folder, jurisdictionState: 'Madhya Pradesh', reviewStatus: 'approved' }), false)
})

test('a bulk accept does not verify the tag', () => {
  const history = [{ changedBy: 'u1', reason: 'bulk accept', change: { reviewStatus: ['proposed', 'approved'] } }]
  assert.equal(stateTagVerified({ ...folder, jurisdictionState: 'Uttarakhand', reviewStatus: 'approved', history }), false)
})

test('a single human accept in registry review verifies it', () => {
  const history = [{ changedBy: 'u1', reason: 'accept in registry review', change: { reviewStatus: ['proposed', 'approved'] } }]
  assert.equal(stateTagVerified({ ...folder, jurisdictionState: 'Uttarakhand', reviewStatus: 'approved', history }), true)
})

test('a human edit of the state field verifies it', () => {
  const history = [{ changedBy: 'u1', reason: 'fix', change: { jurisdictionState: ['Madhya Pradesh', 'Uttarakhand'] } }]
  assert.equal(stateTagVerified({ ...folder, jurisdictionState: 'Uttarakhand', reviewStatus: 'proposed', history }), true)
})

test('an edit by no one (a script) does not verify it', () => {
  const history = [{ changedBy: null, reason: 'sync', change: { jurisdictionState: [null, 'Uttarakhand'] } }]
  assert.equal(stateTagVerified({ ...folder, jurisdictionState: 'Uttarakhand', reviewStatus: 'approved', history }), false)
})

test('a source span from the document text verifies it', () => {
  const evidence = { jurisdictionStateSpan: { text: 'Uttarakhand Building Bye-laws', page: 1 } }
  assert.equal(stateTagVerified({ evidence, jurisdictionState: 'Uttarakhand', reviewStatus: 'proposed', history: [] }), true)
  assert.equal(stateTagVerified({ evidence: { jurisdictionStateSpan: { text: '' } }, jurisdictionState: 'Uttarakhand', reviewStatus: 'proposed', history: [] }), false)
})

test('no tag: nothing to verify', () => {
  assert.equal(stateTagVerified({ evidence: null, jurisdictionState: null, reviewStatus: 'approved', history: [] }), false)
})
