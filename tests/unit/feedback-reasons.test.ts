// Plan ST0.12.02 (RT1-27): feedback with predefined reasons in the Bylaws tab
// and the chat, stored in RagFeedback, linked to the RagQueryLog row (and so
// to its RagTrace rows); signed eval traffic cannot leave feedback; one
// feedback per answer per user. The new reasons are behind
// NEXT_PUBLIC_FEEDBACK_REASONS_V2 (default off: today's five reasons).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { feedbackReasons, feedbackRecord, feedbackRefusal, validateFeedback } from '../../lib/feedback/feedback'
import { REASONS_V1, REASONS_V2, reasonOptions } from '../../lib/feedback/reasons'

const id = '3f2b8c1e-9a4d-4e2f-8b7a-1c2d3e4f5a6b'
const V2 = { NEXT_PUBLIC_FEEDBACK_REASONS_V2: '1' }
const noHeaders = { get: () => null }

test('default: the five current reasons only; the new ones are refused', () => {
  assert.deepEqual(feedbackReasons({}), REASONS_V1)
  assert.equal(validateFeedback({ queryLogId: id, rating: 'down', reasons: ['missing_citation'] }, {}).ok, false)
  assert.equal(validateFeedback({ queryLogId: id, rating: 'down', reasons: ['wrong_figure'] }, {}).ok, true)
})

test('v2: the plan\'s seven reasons, each with a label, the same list on server and client', () => {
  const keys = feedbackReasons(V2)
  assert.deepEqual(keys, REASONS_V2)
  for (const k of ['wrong_figure', 'old_document', 'not_found_but_exists', 'wrong_state', 'unnecessary_question', 'missing_citation', 'other']) assert.ok(keys.includes(k as never), k)
  const opts = reasonOptions(true)
  assert.deepEqual(opts.map((o) => o.key), keys)
  assert.ok(opts.every((o) => o.label.length > 0))
  assert.equal(opts.find((o) => o.key === 'old_document')!.label, 'Wrong edition')
  assert.deepEqual(reasonOptions(false).map((o) => o.key), REASONS_V1)
  const v = validateFeedback({ queryLogId: id, rating: 'down', reasons: ['unnecessary_question', 'missing_citation'], comment: 'asked my plot size twice' }, V2)
  assert.ok(v.ok && v.value.reasons.length === 2 && v.value.comment === 'asked my plot size twice', 'optional text kept with any reason')
})

test('reason stored and linked: the record is keyed to the caller and the answer\'s query-log row', () => {
  const v = validateFeedback({ queryLogId: id, rating: 'down', reasons: ['missing_citation'] }, V2)
  assert.ok(v.ok)
  if (!v.ok) return
  const rec = feedbackRecord('user-1', { id, route: 'bylaws_tab' }, v.value)
  assert.deepEqual(rec.where, { userId_queryLogId: { userId: 'user-1', queryLogId: id } }, 'one feedback per answer per user')
  assert.equal(rec.create.queryLogId, id)
  assert.equal(rec.create.route, 'bylaws_tab')
  assert.deepEqual(rec.create.reasons, ['missing_citation'])
  assert.equal(rec.update.reviewStatus, 'open', 'a changed vote is reviewed again')
  assert.equal(feedbackRecord('user-1', { id, route: 'chat_docs' }, v.value).create.route, 'chat_docs')
})

test('eval traffic cannot leave feedback: eval headers, the eval account, or an eval answer', () => {
  const evalHeaders = { get: (n: string) => (n.toLowerCase() === 'x-forge-eval-run' ? 'mon-1' : null) }
  assert.equal(feedbackRefusal({ headers: evalHeaders, userId: 'user-1', evalAccountId: 'eval-1' })?.status, 401)
  assert.equal(feedbackRefusal({ headers: noHeaders, userId: 'eval-1', evalAccountId: 'eval-1' })?.status, 403)
  assert.equal(feedbackRefusal({ headers: noHeaders, userId: 'user-1', evalAccountId: 'eval-1', log: { isEval: true } })?.status, 403)
  assert.equal(feedbackRefusal({ headers: noHeaders, userId: 'user-1', evalAccountId: 'eval-1', log: { isEval: false } }), null)
  assert.equal(feedbackRefusal({ headers: noHeaders, userId: 'user-1', evalAccountId: null }), null)
})
