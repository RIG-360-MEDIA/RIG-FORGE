// Plan ST1.05.01: real token counts from a tokenizer.json (byte-level BPE, Qwen pre-tokenizer);
// the estimate with a 15% margin, flagged, when no tokenizer is configured.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { answerTokenizer, byteLevelBpe, countTokens, ESTIMATE_MARGIN, resetTokenizer } from '../../../lib/llm/tokenizer'
import { estimateTokens } from '../../../lib/rag/condense'

const vocab = Object.fromEntries(['a', 'b', 'aa', 'aaa', 'Ġ', 'w', 'Ġw', 'o', 'r', 'l', 'd', 'Ġwo', '1', '2'].map((t, i) => [t, i]))

test('BPE merges by rank: the lowest-ranked pair merges first, and merges chain', () => {
  assert.equal(byteLevelBpe({ model: { vocab, merges: [] } }).count('aaa'), 3)
  assert.equal(byteLevelBpe({ model: { vocab, merges: ['a a'] } }).count('aaa'), 2)
  assert.equal(byteLevelBpe({ model: { vocab, merges: ['a a', 'aa a'] } }).count('aaa'), 1)
  // Newer tokenizer.json files store merges as pairs.
  assert.equal(byteLevelBpe({ model: { vocab, merges: [['a', 'a'], ['aa', 'a']] } }).count('aaa'), 1)
})

test('pre-tokenizer: a leading space joins the word (as Ġ), digits split one by one', () => {
  const t = byteLevelBpe({ model: { vocab, merges: ['Ġ w', 'Ġw o'] } })
  assert.equal(t.count(' wo'), 1)
  assert.equal(t.count('world'), 5)
  assert.equal(t.count('12'), 2)
})

test('Devanagari goes through the byte map (counted, never crashing)', () => {
  const t = byteLevelBpe({ model: { vocab, merges: [] } })
  assert.ok(t.count('आवासीय भूखंड') > 0)
})

test('no tokenizer configured: the estimate plus 15%, flagged', () => {
  resetTokenizer()
  const text = 'FAR for a residential plot of 200 sq m'
  assert.equal(answerTokenizer(null), null)
  const c = countTokens(text, null)
  assert.equal(c.estimated, true)
  assert.equal(c.tokens, Math.ceil(estimateTokens(text) * ESTIMATE_MARGIN))
  const real = countTokens('aaa', byteLevelBpe({ model: { vocab, merges: ['a a', 'aa a'] } }))
  assert.deepEqual(real, { tokens: 1, estimated: false })
})

test('an unreadable tokenizer file falls back to the estimate', () => {
  resetTokenizer()
  assert.equal(answerTokenizer('/no/such/tokenizer.json'), null)
  resetTokenizer()
})
