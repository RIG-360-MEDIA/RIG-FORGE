// Plan section 4 (flags) and builder rule: every P5 flag is off unless exactly "true"; production behaviour unchanged on merge.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { flagOn, p5Flags, P5_FLAGS } from '../../../lib/rag/answer-v2/flags'

test('p5 flags: all off by default', () => {
  assert.deepEqual(p5Flags({}), Object.fromEntries(P5_FLAGS.map((f) => [f, false])))
})

test('p5 flags: only "true" (trimmed, any case) turns one on', () => {
  for (const v of ['true', 'TRUE', ' true ']) assert.equal(flagOn('RAG_VERIFY_V2', { RAG_VERIFY_V2: v }), true, v)
  for (const v of ['1', 'yes', 'on', '', 'false', 'truee']) assert.equal(flagOn('RAG_VERIFY_V2', { RAG_VERIFY_V2: v }), false, v)
})

test('p5 flags: the plan\'s flags, RAG_VERIFY_V2 first (RT2-06)', () => {
  assert.deepEqual([...P5_FLAGS], ['RAG_VERIFY_V2', 'RAG_ANSWER_MODES', 'RAG_CALCULATOR', 'RAG_CLARIFY_V2', 'RAG_HINDI_RENDER'])
})
