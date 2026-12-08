// Gap C6: long questions are condensed before embedding, keeping numbers, place and use.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { condenseQuery, CONDENSED_BUDGET, estimateTokens, LONG_QUERY_TOKENS } from '../../lib/rag/condense'

const filler = (n: number) => Array.from({ length: n }, (_, i) => `The client called again on day ${i % 7 === 0 ? 'one' : 'two'} and we discussed the colour of the lobby tiles and the furniture layout at length.`).join(' ')

test('C6: a short question is searched as typed', () => {
  const q = 'FAR for a 200 sq m residential plot in Dehradun'
  assert.deepEqual(condenseQuery(q), { text: q, condensed: false, tokens: estimateTokens(q) })
})

test('C6: token estimate: Devanagari costs more per character than English', () => {
  assert.ok(estimateTokens('देहरादून में सेटबैक') > estimateTokens('setback in dehra'))
  assert.equal(estimateTokens(''), 0)
})

test('C6: a long message keeps the question, its numbers, place and use, within the budget', () => {
  const long = `${filler(20)} Our plot in Dehradun is 450 sq m and the building will be commercial. ${filler(15)} What is the maximum ground coverage allowed?`
  assert.ok(estimateTokens(long) > LONG_QUERY_TOKENS)
  const c = condenseQuery(long)
  assert.equal(c.condensed, true)
  assert.ok(estimateTokens(c.text) <= CONDENSED_BUDGET + 5, `condensed to ${estimateTokens(c.text)}`)
  assert.match(c.text, /450 sq m/)
  assert.match(c.text, /Dehradun/)
  assert.match(c.text, /commercial/)
  assert.match(c.text, /maximum ground coverage allowed\?/)
  // Header first: what the question asks, readable by the constraint matcher.
  assert.match(c.text, /^ground coverage \(commercial\) for a 450 sq m plot, Dehradun\./)
})

test('C6: a long Hindi message keeps its numbers and place', () => {
  const pad = Array.from({ length: 60 }, () => 'क्लाइंट ने फिर से लॉबी की टाइल्स और फर्नीचर के बारे में लंबी बात की।').join(' ')
  const long = `${pad} हमारा भूखंड लखनऊ में 300 वर्ग मीटर का आवासीय है। ${pad} सेटबैक कितना होगा?`
  const c = condenseQuery(long)
  assert.equal(c.condensed, true)
  assert.match(c.text, /लखनऊ/)
  assert.match(c.text, /300 वर्ग मीटर/)
  assert.match(c.text, /सेटबैक कितना होगा\?/)
})

test('C6: deterministic', () => {
  const long = `${filler(30)} FAR for a 1000 sq m hotel in Mussoorie?`
  assert.equal(condenseQuery(long).text, condenseQuery(long).text)
})
