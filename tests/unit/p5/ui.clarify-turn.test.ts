// S5.11: clarify turn model, show-all phrase, unconfirmed label, flag-off, feedback reasons.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { askText } from '../../../lib/assistant/clarify-v2/policy'
import { wantsAllCases } from '../../../lib/rag/answer-v2/answer-modes'
import { unconfirmedLabel } from '../../../lib/rag/answer-v2/verify-v2'
import { FEEDBACK_REASONS } from '../../../lib/feedback/feedback'
import { parseClarifyTurn, showAllText } from '../../../lib/ui/p5/clarify-turn'
import { NO_FEATURES, uiFeatures } from '../../../lib/ui/p5/features'
import { ACCEPTED_REASON_KEYS, P5_REASONS } from '../../../lib/ui/p5/feedback-reasons'
import { unconfirmedReason } from '../../../lib/ui/p5/unconfirmed'

test('chips come from the server options; one question', () => {
  const m = parseClarifyTurn(askText('use', ['residential', 'commercial', 'hotel'], false))!
  assert.deepEqual(m.options, ['residential', 'commercial', 'hotel'])
  assert.ok(m.question.startsWith('What is the building used for'))
  assert.ok(!m.question.includes('Options in the documents'))
})
test('no options -> no chips; Hindi works', () => {
  assert.deepEqual(parseClarifyTurn(askText('state', [], false))!.options, [])
  const h = parseClarifyTurn(askText('state', ['उत्तर प्रदेश', 'दिल्ली'], true))!
  assert.deepEqual(h.options, ['उत्तर प्रदेश', 'दिल्ली'])
  assert.equal(h.hindi, true)
})
test('ordinary answer text is not a clarify turn', () => {
  assert.equal(parseClarifyTurn('The FAR is 1.5 [1].'), null)
})
test('show-all text is understood by clarify v2', () => {
  assert.ok(wantsAllCases(showAllText(false)))
  assert.ok(wantsAllCases(showAllText(true)))
})
test('unconfirmed label is recognised, plain emphasis is not', () => {
  const lab = unconfirmedLabel(['no_citation'], false).replace(/^ _|_$/g, '')
  assert.ok(unconfirmedReason(lab))
  assert.ok(unconfirmedReason(unconfirmedLabel(['no_citation'], true).replace(/^ _|_$/g, '')))
  assert.equal(unconfirmedReason('important'), null)
})
test('flag off or unknown: every UI piece off (renders as today)', () => {
  assert.deepEqual(uiFeatures(null), NO_FEATURES)
  assert.deepEqual(uiFeatures({}), NO_FEATURES)
  assert.deepEqual(uiFeatures({ RAG_ANSWER_MODES: false, RAG_CLARIFY_V2: false, RAG_VERIFY_V2: false }), NO_FEATURES)
  assert.equal(uiFeatures({ RAG_CLARIFY_V2: true }).clarifyTurn, true)
  assert.equal(uiFeatures({ RAG_CLARIFY_V2: true }).caseTable, false)
})
test('six reasons; only server-accepted ones are submittable; list matches the server', () => {
  assert.equal(P5_REASONS.length, 6)
  assert.deepEqual([...ACCEPTED_REASON_KEYS], [...FEEDBACK_REASONS])
  assert.deepEqual(P5_REASONS.filter((r) => r.submittable).map((r) => r.key), ['wrong_figure', 'not_found_but_exists'])
})
