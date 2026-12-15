// Plan ST5.06.02: with RAG_ANSWER_MODES off, the P1 prompt (including the caution line) is byte-identical.
// SNAPSHOT is the sha256 of buildAnswerMessages on origin/main d3da929 for the fixture below.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

import { buildAnswerMessages, type RagRetrieval } from '../../../lib/rag/answer'

export const FIXTURE: RagRetrieval = {
  source: 'bylaws',
  query: 'FAR residential 200 sq m Dehradun',
  requirement: 'FAR for a 200 sq m residential plot',
  allMatched: false,
  state: 'Uttarakhand',
  passages: [
    { server: 's', path: '/b/MDDA.pdf', fileName: 'MDDA Building Bylaws 2025.pdf', chunkIndex: 3, score: 0.71, text: 'Residential plots 150-250 sq m: ground coverage 60%, FAR 1.6.', values: 'Ground coverage 60%, FAR 1.6', matchedRow: '150-250 60 1.6', year: 2025 },
    { server: 's', path: '/b/Draft.pdf', fileName: 'Draft_Bylaws_2017.pdf', chunkIndex: 1, score: 0.52, text: 'Draft: FAR 2.0 for residential.', year: 2017 },
  ],
}
const QUESTION = 'What is the FAR for a 200 sq m residential plot in Dehradun?'
const HISTORY = [{ role: 'user' as const, content: 'hi' }, { role: 'assistant' as const, content: 'Hello' }]
const SNAPSHOT = '47e9c7f8eef0ef3489e9f488950f8066364a2e970a351d8bfc26ad3f273c4b53'

const hash = () => createHash('sha256').update(JSON.stringify(buildAnswerMessages(FIXTURE, QUESTION, HISTORY, 'Acme'))).digest('hex')

test('answer.flagoff.snapshot: flag unset or off (not "1"/"true") gives the main prompt byte for byte', () => {
  const before = process.env.RAG_ANSWER_MODES
  try {
    for (const v of [undefined, '', 'false', '1', 'TRUE ']) {
      if (v === undefined) delete process.env.RAG_ANSWER_MODES
      else process.env.RAG_ANSWER_MODES = v
      if (v === 'TRUE ' || v === '1') continue // the flag grammar: "1" and "true" (trimmed, any case) are on
      assert.equal(hash(), SNAPSHOT, `RAG_ANSWER_MODES=${JSON.stringify(v)}`)
      const sys = String(buildAnswerMessages(FIXTURE, QUESTION, HISTORY, 'Acme')[0]!.content)
      assert.match(sys, /reply with exactly NOT_IN_DOCUMENTS and nothing else/, 'the P1 caution line is kept')
    }
  } finally {
    if (before === undefined) delete process.env.RAG_ANSWER_MODES
    else process.env.RAG_ANSWER_MODES = before
  }
})

test('answer.flagoff.snapshot: flag on gives the mode prompt instead', () => {
  const before = process.env.RAG_ANSWER_MODES
  process.env.RAG_ANSWER_MODES = 'true'
  try {
    assert.notEqual(hash(), SNAPSHOT)
    assert.match(String(buildAnswerMessages(FIXTURE, QUESTION, HISTORY, 'Acme')[0]!.content), /AUTHORITY ORDER/)
  } finally {
    if (before === undefined) delete process.env.RAG_ANSWER_MODES
    else process.env.RAG_ANSWER_MODES = before
  }
})
