// Gap F14: when no provider answers, the document answer is the passages
// themselves, quoted with [n] citations that the source footer understands,
// and the router hands out no model while every breaker is open.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { retrievalOnlyAnswer } from '../../lib/rag/retrieval-only'
import { citedPassages, type RagPassage, type RagRetrieval } from '../../lib/rag/answer'

const passage = (n: number, extra: Partial<RagPassage> = {}): RagPassage => ({
  server: 'WD', path: `/Bylaws/doc${n}.pdf`, fileName: `doc${n}.pdf`, chunkIndex: n, score: 0.9 - n / 10,
  text: `Line one of passage ${n}.\nFAR 1.${n} for plots up to 200 sq m.`, ...extra,
})

const retrieval = (passages: RagPassage[], over: Partial<RagRetrieval> = {}): RagRetrieval => ({
  source: 'bylaws', query: 'far for 150 sq m', passages, requirement: null, allMatched: true, ...over,
})

test('quotes the top passages exactly, numbered, with the document name', () => {
  const r = retrieval([passage(1), passage(2, { section: 'Table 4', matchedRow: '150-200 | 1.75' })])
  const text = retrievalOnlyAnswer(r, 'What is the FAR?')
  assert.match(text, /unavailable right now/)
  assert.match(text, /\[1\] \*\*doc1\.pdf\*\*\n> Line one of passage 1\.\n> FAR 1\.1 for plots up to 200 sq m\./)
  assert.match(text, /\[2\] \*\*doc2\.pdf, Table 4\*\*\n> 150-200 \| 1\.75/, 'matched row preferred')
  assert.deepEqual(citedPassages(text, r.passages).map((p) => p.fileName), ['doc1.pdf', 'doc2.pdf'])
})

test('at most four passages; long passages cut at a word', () => {
  const long = 'word '.repeat(400)
  const r = retrieval([1, 2, 3, 4, 5].map((n) => passage(n, n === 1 ? { text: long } : {})))
  const text = retrievalOnlyAnswer(r)
  assert.ok(!text.includes('[5]'))
  const first = text.split('[2]')[0]!
  assert.ok(first.length < 800)
  assert.match(first, /word …/)
})

test('partial match is said; Hindi question gets a Hindi note; empty gets a clear message', () => {
  const partial = retrievalOnlyAnswer(retrieval([passage(1)], { allMatched: false, requirement: 'FAR for a 2,000 sq m plot' }))
  assert.match(partial, /no passage covers FAR for a 2,000 sq m plot completely/)
  assert.match(retrievalOnlyAnswer(retrieval([passage(1)]), 'एफएआर क्या है?'), /स्रोत/)
  assert.match(retrievalOnlyAnswer(retrieval([])), /no matching passage/)
})

test('router: an open breaker is skipped; all open means no model and allProvidersOpen', async () => {
  process.env.ASSISTANT_ENABLED = 'true'
  process.env.ASSISTANT_PROVIDER_ORDER = 'groq,gemini'
  process.env.GROQ_API_KEYS = 'fake-groq-key'
  process.env.GEMINI_API_KEYS = 'fake-gemini-key'
  delete process.env.LOCAL_LLM_BASE_URL
  delete process.env.OPENAI_API_KEYS
  delete process.env.OPENAI_API_KEY
  const { selectNextModel, allProvidersOpen } = await import('../../lib/llm/provider')
  const { providerBreakers } = await import('../../lib/llm/circuit-breaker')
  providerBreakers.reset()
  assert.equal(selectNextModel()?.provider, 'groq')
  for (let i = 0; i < 3; i++) providerBreakers.recordFailure('groq', 'test outage')
  assert.equal(selectNextModel()?.provider, 'gemini')
  assert.equal(allProvidersOpen(), false)
  for (let i = 0; i < 3; i++) providerBreakers.recordFailure('gemini', 'test outage')
  assert.equal(selectNextModel(), null)
  assert.equal(allProvidersOpen(), true)
  providerBreakers.reset()
})
