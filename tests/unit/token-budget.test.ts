// RC5 (9 Dec 2026): a document answer's prompt is cut to the brain's context by
// dropping the lowest-ranked passages, never by letting the server truncate it.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { BRAIN_CONTEXT_TOKENS, estimateTokens, fitsBrain, largestFitting, messagesTokens } from '../../lib/llm/token-budget'
import { highestCitation } from '../../lib/rag/answer'

test('estimates over-count English and Hindi against measured ratios', () => {
  // Measured with the served model: English about 3.7 characters per token, Hindi about 2.2.
  const en = 'The floor area ratio shall be 1.5 for plots up to 200 square metres. '.repeat(100)
  const hi = 'भूखण्ड क्षेत्रफल 200 वर्ग मीटर तक एफ.ए.आर. 1.5 होगा। '.repeat(100)
  assert.ok(estimateTokens(en) >= en.length / 3.7)
  assert.ok(estimateTokens(hi) >= [...hi].filter((c) => c.charCodeAt(0) >= 128).length / 2.2)
})

test('number tables are counted safely (every digit and column gap is a token)', () => {
  // Measured 9 Dec with the served model: 3,960 characters, 3,311 tokens.
  const table = 'Up to 150   65   1.75   3.0   1.5\n150-300   60   2.00   3.0   2.0\n'.repeat(60)
  assert.ok(estimateTokens(table) >= 3_311)
})

test('the output budget counts against the context', () => {
  const msgs = [{ role: 'user' as const, content: 'x'.repeat(36_000) }]   // ~9,000 tokens by the estimate
  assert.equal(fitsBrain(msgs, 1_000), true)
  assert.equal(fitsBrain(msgs, 4_000), true)                              // capped at the brain's 2,500
  assert.equal(fitsBrain([{ role: 'user' as const, content: 'x'.repeat(45_000) }], 2_500), false)
})

test('largestFitting keeps as many passages as fit, never fewer than asked', () => {
  const passage = 'प'.repeat(1_800)                                       // ~1,000 tokens each
  const build = (n: number) => [{ role: 'system' as const, content: 'rules' }, { role: 'user' as const, content: Array(n).fill(passage).join('\n') }]
  const n = largestFitting(16, 3, build, 2_500)
  assert.ok(n < 16 && n >= 3)
  assert.ok(messagesTokens(build(n)) + 2_500 <= BRAIN_CONTEXT_TOKENS)
  assert.ok(messagesTokens(build(n + 1)) + 2_500 > BRAIN_CONTEXT_TOKENS - 64)
  assert.equal(largestFitting(16, 15, build, 2_500), 15)                  // the floor wins
  assert.equal(largestFitting(4, 3, build, 2_500), 4)                     // already fits
})

test('the cross-check never drops a passage the draft cites', () => {
  assert.equal(highestCitation('FAR is 1.5 [2] and coverage 60% [11].'), 11)
  assert.equal(highestCitation('no citations'), 0)
})
