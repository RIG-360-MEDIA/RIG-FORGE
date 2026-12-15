// Plan ST5.06.04 (HARD in CI): 0 citations to passages not in the prompt; 0 "Sources" blocks without a citation (gap D4).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { showSources, validateCitations } from '../../../lib/rag/answer-v2/citations'

test('ST5.06.04: citations to passages that were not shown are removed, never renumbered', () => {
  const r = validateCitations('FAR 1.5 [1]. Coverage 60% [7]. Height 12 m [2][0].', 3)
  assert.equal(r.text, 'FAR 1.5 [1]. Coverage 60% . Height 12 m [2].')
  assert.deepEqual(r.cited, [1, 2])
  assert.deepEqual(r.invalid, [7, 0])
})

test('ST5.06.04: gpt-oss brackets are read as citations', () => {
  assert.deepEqual(validateCitations('FAR 1.5 【2】', 2).cited, [2])
  assert.equal(validateCitations('FAR 1.5 【2】', 2).text, 'FAR 1.5 [2]')
})

test('ST5.06.04: no Sources block for an answer that cites nothing valid', () => {
  assert.equal(showSources('The bylaws do not say.', 3), false)
  assert.equal(showSources('FAR 1.5 [9].', 3), false)
  assert.equal(showSources('FAR 1.5 [3].', 3), true)
})
