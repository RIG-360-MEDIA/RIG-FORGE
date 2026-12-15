// PR-C carried behind the v2 flags: absence claims in a bylaws answer are replaced only with
// RAG_RETRIEVAL_V2=1 and RAG_ABSENCE_REWRITE=1 (an answer-behaviour switch of its own, RT1-04).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { finalBylawsAnswer, type RagRetrieval } from '../../../lib/rag/answer'
import { ABSENCE_REPLACEMENT } from '../../../lib/rag/v2/absence'

const r: RagRetrieval = { source: 'bylaws', query: 'q', requirement: null, allMatched: true, passages: [] }
const answer = 'The 2008 edition has no such row for hotels.'

test('flags off: the answer is not rewritten', () => {
  assert.ok(finalBylawsAnswer(answer, r, 'q').includes('has no such row'))
})

test('both flags on: the absence claim is replaced by what the search can know', () => {
  Object.assign(process.env, { RAG_RETRIEVAL_V2: '1', RAG_ABSENCE_REWRITE: '1' })
  try {
    const out = finalBylawsAnswer(answer, r, 'q')
    assert.ok(!out.includes('has no such row'))
    assert.ok(out.includes(ABSENCE_REPLACEMENT))
  } finally {
    delete process.env.RAG_RETRIEVAL_V2
    delete process.env.RAG_ABSENCE_REWRITE
  }
})
