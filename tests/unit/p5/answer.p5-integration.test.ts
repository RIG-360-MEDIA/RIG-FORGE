// The P5 hooks in lib/rag/answer.ts: off = unchanged; on = flag-not-delete, calc blocks, informed abstention.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { finalBylawsAnswer, type RagRetrieval } from '../../../lib/rag/answer'
import { abstentionText, answerFromRetrieval } from '../../../lib/rag/answer-v2/integration'

const FLAGS = ['RAG_ANSWER_MODES', 'RAG_CALCULATOR', 'RAG_VERIFY_V2'] as const
function withFlags<T>(on: Array<(typeof FLAGS)[number]>, fn: () => T): T {
  const before = FLAGS.map((f) => process.env[f])
  for (const f of FLAGS) process.env[f] = on.includes(f) ? 'true' : 'false'
  try { return fn() } finally { FLAGS.forEach((f, i) => { if (before[i] === undefined) delete process.env[f]; else process.env[f] = before[i] }) }
}

const r: RagRetrieval = {
  source: 'bylaws', query: 'coverage abadi 800 sq m', requirement: null, allMatched: true, state: 'Uttar Pradesh',
  passages: [{ server: 's', path: '/b/gnida.pdf', fileName: 'blawsengpart3.pdf', chunkIndex: 1, score: 0.7, text: '1001-2000 square meter 10 metre 4.5 metre. 501-1000 square metre 70%.', values: 'Maximum permissible ground coverage 70%', matchedRow: '501-1000 square metre 70%' }],
}
const q = 'Greater Noida village abadi, 800 sq m plot: maximum ground coverage?'
const draft = 'For an 800 sq m village abadi plot in Greater Noida, the maximum ground coverage is 10% [1].'

test('flags off: v1 replaces the sentence (current production behaviour)', () => {
  const out = withFlags([], () => finalBylawsAnswer(draft, r, q))
  assert.doesNotMatch(out, /could not be confirmed/)
})

test('RAG_VERIFY_V2: the figure is kept, flagged, and not the headline', () => {
  const out = withFlags(['RAG_VERIFY_V2'], () => finalBylawsAnswer(draft, r, q))
  assert.match(out, /could not be confirmed against the cited table row/)
  assert.match(out, /Could not verify:.*10%/)
})

test('RAG_CALCULATOR: a calc block becomes the computed line; the computed figure passes the verifier', () => {
  const text = 'The maximum ground coverage is 70% [1].\n\n```calc\n{"fn": "coverageArea", "args": {"plotAreaSqm": 800, "coveragePct": 70}, "citations": [1]}\n```'
  const out = withFlags(['RAG_CALCULATOR', 'RAG_VERIFY_V2'], () => finalBylawsAnswer(text, r, q))
  assert.match(out, /800 sq m × 70% = 560 sq m \[1\] \(computed by the system\)/)
  assert.doesNotMatch(out, /unconfirmed/)
})

test('RAG_ANSWER_MODES: invalid citations removed from the final answer', () => {
  const out = withFlags(['RAG_ANSWER_MODES'], () => finalBylawsAnswer('The maximum ground coverage is 70% [1][4].', r, q))
  assert.doesNotMatch(out, /\[4\]/)
  assert.match(out, /70% \[1\]/)
})

test('RAG_ANSWER_MODES: sufficiency gate on bylaws only, off = always answer', () => {
  const weak: RagRetrieval = { ...r, passages: [{ ...r.passages[0]!, score: 0.1, values: undefined, matchedRow: undefined }], allMatched: false, requirement: 'coverage for 800 sq m' }
  assert.equal(withFlags([], () => answerFromRetrieval(weak, q)), true)
  assert.equal(withFlags(['RAG_ANSWER_MODES'], () => answerFromRetrieval(weak, q)), false)
  assert.equal(withFlags(['RAG_ANSWER_MODES'], () => answerFromRetrieval(r, q)), true)
  assert.equal(withFlags(['RAG_ANSWER_MODES'], () => answerFromRetrieval({ ...weak, source: 'nas' }, q)), true)
  assert.match(abstentionText(weak, q, null), /Uttar Pradesh bylaws[\s\S]*Closest sources:\n- blawsengpart3\.pdf/)
})

test('#33 trace: the P5 branch emits answer.final too (MERGE-ORDER step 6), v1 unchanged', async () => {
  const { setTraceSink } = await import('../../../lib/rag/trace')
  const events: Array<{ stage: string; data: Record<string, unknown> }> = []
  setTraceSink((stage, data) => { if (stage === 'answer.final') events.push({ stage, data: data as Record<string, unknown> }) })
  try {
    withFlags(['RAG_VERIFY_V2'], () => finalBylawsAnswer(draft, r, q))
    assert.equal(events.length, 1, 'one answer.final event on the P5 branch')
    assert.equal(events[0].data.path, 'p5')
    assert.equal(events[0].data.flagged, 1, 'the unconfirmed 10% is flagged')
    assert.deepEqual(events[0].data.removed, [], 'v2 labels figures, it removes none')
    events.length = 0
    withFlags([], () => finalBylawsAnswer(draft, r, q))
    assert.equal(events.length, 1, 'one answer.final event on the v1 branch')
    assert.equal(events[0].data.path, undefined)
  } finally {
    setTraceSink(null)
  }
})
