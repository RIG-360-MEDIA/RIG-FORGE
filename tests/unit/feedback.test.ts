// Gap G4: feedback validation (reasons, masking) and the review window.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { FEEDBACK_REASONS, reviewWindow, validateFeedback } from '../../lib/feedback/feedback'
import { toolCallsForStorage } from '../../lib/privacy/tool-call-log'

const id = '3f2b8c1e-9a4d-4e2f-8b7a-1c2d3e4f5a6b'

test('thumbs up: no reasons; thumbs down: at least one known reason', () => {
  assert.deepEqual(validateFeedback({ queryLogId: id, rating: 'up' }), { ok: true, value: { queryLogId: id, rating: 'up', reasons: [], comment: null } })
  assert.equal(validateFeedback({ queryLogId: id, rating: 'up', reasons: ['wrong_figure'] }).ok, false)
  assert.equal(validateFeedback({ queryLogId: id, rating: 'down' }).ok, false)
  assert.equal(validateFeedback({ queryLogId: id, rating: 'down', reasons: ['made_up'] }).ok, false)
  const v = validateFeedback({ queryLogId: id, rating: 'down', reasons: ['wrong_state', 'wrong_state', 'old_document'] })
  assert.ok(v.ok && v.value.reasons.length === 2)
})

test('"other" needs words; comments are length-capped and masked', () => {
  assert.equal(validateFeedback({ queryLogId: id, rating: 'down', reasons: ['other'] }).ok, false)
  assert.equal(validateFeedback({ queryLogId: id, rating: 'down', reasons: ['other'], comment: 'x'.repeat(1001) }).ok, false)
  const v = validateFeedback({ queryLogId: id, rating: 'down', reasons: ['other'], comment: 'My PAN is ABCPE1234F, the FAR is wrong' })
  assert.ok(v.ok)
  if (v.ok) assert.ok(!v.value.comment?.includes('ABCPE1234F'), 'PAN masked')
})

test('bad ids and ratings refused', () => {
  assert.equal(validateFeedback({ queryLogId: 'abc', rating: 'up' }).ok, false)
  assert.equal(validateFeedback({ queryLogId: id, rating: 'meh' }).ok, false)
  assert.equal(validateFeedback({ queryLogId: id, rating: 'down', reasons: 'wrong_figure' }).ok, false)
})

test('reason tags match the SQL check constraint', async () => {
  const { readFileSync } = await import('node:fs')
  const sql = readFileSync('prisma/manual/2026-12-09-rag-feedback.sql', 'utf8')
  for (const r of FEEDBACK_REASONS) assert.ok(sql.includes(`'${r}'`), r)
})

test('review window: default 7 days, bounded', () => {
  const now = new Date('2026-12-09T00:00:00Z')
  assert.equal(reviewWindow(null, now).days, 7)
  assert.equal(reviewWindow('30', now).from.toISOString(), '2026-11-09T00:00:00.000Z')
  assert.equal(reviewWindow('0', now).days, 7)
  assert.equal(reviewWindow('9999', now).days, 7)
})

test('the stored tool call keeps the query log id (and only a valid one)', () => {
  const stored = toolCallsForStorage([{ name: 'bylaws_search', args: { query: 'far' }, result: { passages: 3, allMatched: true, queryLogId: id }, errored: false }])
  assert.equal(stored?.[0]?.result?.queryLogId, id)
  const bad = toolCallsForStorage([{ name: 'x', args: {}, result: { queryLogId: 'DROP TABLE' }, errored: false }])
  assert.equal(bad?.[0]?.result?.queryLogId, undefined)
})
