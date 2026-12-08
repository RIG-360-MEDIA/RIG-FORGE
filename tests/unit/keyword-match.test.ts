// Gaps B9, B10: whole-word matching for keywords and table labels.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { tokenMatches } from '../../lib/rag/qdrant'

test('B10: "far" does not match farm or farther; whole words still match', () => {
  assert.equal(tokenMatches('far', 'Farm house plots and farther areas'), false)
  assert.equal(tokenMatches('far', 'Maximum FAR 1.75 for plots'), true)
  assert.equal(tokenMatches('setback', 'Minimum setbacks shall be'), true)
  assert.equal(tokenMatches('shop', 'workshop area'), false)
  assert.equal(tokenMatches('भवन', 'आवासीय भवनों के लिए'), true)
})
