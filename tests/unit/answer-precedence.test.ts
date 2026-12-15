// RT-B-10: #47 (retrieval v2) and #45 (answer v2) hook the same functions in
// answer.ts and understand.ts. One precedence decides which hooks run; with
// both PRs' flags on, no feature is silently switched off: every stage that
// can compose runs, and the ones that cannot are reported as conflicts.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { answerHooks } from '../../lib/rag/answer-precedence'
import { finalBylawsAnswer, type RagRetrieval } from '../../lib/rag/answer'
import { ABSENCE_REPLACEMENT } from '../../lib/rag/v2/absence'

const BOTH = {
  RAG_RETRIEVAL_V2: '1', RAG_CONTEXT_V2: '1', RAG_ABSENCE_REWRITE: '1', RAG_PROMPT_VARIANT: 'short',
  RAG_ANSWER_MODES: 'true', RAG_VERIFY_V2: 'true', RAG_CALCULATOR: 'true', RAG_CLARIFY_V2: 'true',
}

// The B1 quality switches set off explicitly: their default comes from config/flags.json (S1.08).
const B1_OFF = { RAG_RETRIEVAL_V2: '0', RAG_RERANK_GATE: '0', RAG_CONTEXT_V2: '0' }

function withEnv<T>(env: Record<string, string>, fn: () => T): T {
  const keys = Object.keys(BOTH)
  const before = keys.map((k) => process.env[k])
  for (const k of keys) delete process.env[k]
  Object.assign(process.env, env)
  try { return fn() } finally { keys.forEach((k, i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i] }) }
}

test('all flags off: the v1 hooks, no conflicts', () => {
  assert.deepEqual(answerHooks(B1_OFF), { prompt: 'classic', final: ['verify-v1'], plan: 'v1', conflicts: [] })
})

test('#45 and #47 flags all on: both final stages run, prompt and plan precedence are reported, not silent', () => {
  const h = answerHooks(BOTH)
  assert.deepEqual(h.final, ['p5-final', 'absence-rewrite'])
  assert.equal(h.prompt, 'modes')
  assert.equal(h.plan, 'retrieval-v2')
  assert.equal(h.conflicts.length, 2)
  assert.ok(h.conflicts.some((c) => /RAG_PROMPT_VARIANT=short/.test(c) && /RAG_ANSWER_MODES/.test(c)))
  assert.ok(h.conflicts.some((c) => /RAG_CLARIFY_V2/.test(c) && /RAG_RETRIEVAL_V2/.test(c)))
})

test('each side alone keeps its own hooks', () => {
  assert.deepEqual(answerHooks({ RAG_RETRIEVAL_V2: '1', RAG_CONTEXT_V2: '1', RAG_ABSENCE_REWRITE: '1', RAG_PROMPT_VARIANT: 'short' }), { prompt: 'short', final: ['verify-v1', 'absence-rewrite'], plan: 'retrieval-v2', conflicts: [] })
  assert.deepEqual(answerHooks({ ...B1_OFF, RAG_ANSWER_MODES: 'true', RAG_CLARIFY_V2: 'true' }), { prompt: 'modes', final: ['p5-final'], plan: 'clarify-v2', conflicts: [] })
})

test('finalBylawsAnswer with both PRs on: the P5 citation check AND the absence rewrite both apply', () => {
  const r: RagRetrieval = {
    source: 'bylaws', query: 'q', requirement: null, allMatched: true,
    passages: [{ server: 's', path: '/b/x.pdf', fileName: 'x.pdf', chunkIndex: 1, score: 0.7, text: 'Hotels: FAR 2.0.' }],
  }
  const out = withEnv(BOTH, () => finalBylawsAnswer('The FAR for hotels is 2.0 [1][4]. The 2008 edition has no such row for hotels.', r, 'FAR for hotels?'))
  assert.doesNotMatch(out, /\[4\]/, 'P5 final (invalid citation removed) must run')
  assert.ok(!out.includes('has no such row'), 'the absence rewrite must run too')
  assert.ok(out.includes(ABSENCE_REPLACEMENT))
})
