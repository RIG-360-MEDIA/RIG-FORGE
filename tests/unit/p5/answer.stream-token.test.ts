// Plan ST5.06.02 / gap D5: the refusal token is stripped from streams (existing markerStripper) and from final text.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { markerStripper, NO_ANSWER } from '../../../lib/rag/answer'
import { NO_ANSWER_TOKEN, stripNoAnswerToken } from '../../../lib/rag/answer-v2/answer-modes'

test('answer.stream-token: the v2 token is the same one the stream strips', () => {
  assert.equal(NO_ANSWER_TOKEN, NO_ANSWER)
})

test('answer.stream-token: split across chunks, it never reaches the user', () => {
  let out = ''
  const s = markerStripper(NO_ANSWER, (d) => { out += d })
  for (const d of ['The FAR is 1.5 [1]. NOT_IN_', 'DOCU', 'MENTS', ' done']) s.push(d)
  s.end()
  assert.doesNotMatch(out, /NOT_IN|DOCUMENTS/)
  assert.match(out, /The FAR is 1\.5 \[1\]\./)
  assert.equal(stripNoAnswerToken(`x ${NO_ANSWER} y`), 'x y')
})
