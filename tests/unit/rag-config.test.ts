// Gap C3: lost or mismatched search settings are refused, not defaulted.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ragConfigProblems } from '../../lib/rag/config'

const good = {
  HF_EMBEDDING_MODEL: 'intfloat/multilingual-e5-large', HF_EMBEDDING_DIM: '1024',
  QDRANT_COLLECTION: 'nas_documents_e5', QDRANT_BYLAWS_COLLECTION: 'trijya_bylaws_e5', RAG_MIN_SCORE: '0.82',
}

test('C3: the live settings pass', () => {
  assert.deepEqual(ragConfigProblems(good), [])
})

test('C3: missing model, dimension or collections are reported', () => {
  const p = ragConfigProblems({})
  assert.ok(p.some((x) => x.includes('HF_EMBEDDING_MODEL')))
  assert.ok(p.some((x) => x.includes('HF_EMBEDDING_DIM')))
  assert.ok(p.some((x) => x.includes('QDRANT_COLLECTION')))
})

test('C3: a dimension that does not match the model is reported', () => {
  const p = ragConfigProblems({ ...good, HF_EMBEDDING_DIM: '384' })
  assert.equal(p.length, 1)
  assert.match(p[0], /does not match/)
})
