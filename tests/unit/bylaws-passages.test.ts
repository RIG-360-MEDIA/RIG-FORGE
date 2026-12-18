import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bylawsPassageLimit } from '../../lib/rag/bylaws-passages'

function withEnv(v: string | undefined, fn: () => void) {
  const had = process.env.RAG_BYLAWS_PASSAGES
  if (v === undefined) delete process.env.RAG_BYLAWS_PASSAGES
  else process.env.RAG_BYLAWS_PASSAGES = v
  try { fn() } finally {
    if (had === undefined) delete process.env.RAG_BYLAWS_PASSAGES
    else process.env.RAG_BYLAWS_PASSAGES = had
  }
}

test('defaults to 8 passages', () => withEnv(undefined, () => assert.equal(bylawsPassageLimit(), 8)))
test('takes a whole number from 4 to 16', () => {
  withEnv('12', () => assert.equal(bylawsPassageLimit(), 12))
  withEnv('4', () => assert.equal(bylawsPassageLimit(), 4))
  withEnv('16', () => assert.equal(bylawsPassageLimit(), 16))
})
test('falls back to 8 for anything else', () => {
  for (const v of ['3', '17', '10.5', 'abc', '', '-12']) withEnv(v, () => assert.equal(bylawsPassageLimit(), 8))
})
