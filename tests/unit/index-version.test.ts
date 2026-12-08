// Gap F3: an index built with another embedder, size or prefix is refused.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { versionMismatches } from '../../lib/rag/index-version'

const row = { embedder: 'intfloat/multilingual-e5-large', dims: 1024, queryPrefix: 'query: ', passagePrefix: 'passage: ' }
const app = { embedder: 'intfloat/multilingual-e5-large', dims: 1024, queryPrefix: 'query: ', passagePrefix: 'passage: ' }

test('F3: matching settings pass', () => {
  assert.deepEqual(versionMismatches(row, app), [])
})

test('F3: model, size and prefix changes are each reported', () => {
  assert.equal(versionMismatches(row, { ...app, embedder: 'BAAI/bge-m3' }).length, 1)
  assert.equal(versionMismatches(row, { ...app, dims: 384 }).length, 1)
  assert.equal(versionMismatches(row, { ...app, queryPrefix: '' }).length, 1)
  assert.equal(versionMismatches(row, { embedder: 'BAAI/bge-small-en-v1.5', dims: 384, queryPrefix: '', passagePrefix: '' }).length, 4)
})
