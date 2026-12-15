// Plan ST5.04.02: never more than one extra retrieval; abstention lists sources; never an answer from memory (gap D2).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { closestSources, informedAbstention, sufficiencyLoop, type SufficiencyResult } from '../../../lib/rag/answer-v2/sufficiency'

type R = { name: string; ok: boolean; score: number }
const check = (r: R): SufficiencyResult => ({ sufficient: r.ok, score: r.score, reasons: r.ok ? [] : ['weak'] })

test('ST5.04.02: sufficient first retrieval: answer, no extra retrieval', async () => {
  let widened = 0
  const out = await sufficiencyLoop<R>({ first: { name: 'a', ok: true, score: 0.8 }, check, widen: async () => { widened++; return null } })
  assert.equal(out.decision, 'answer')
  assert.equal(out.extraRetrievals, 0)
  assert.equal(widened, 0)
})

test('ST5.04.02: insufficient then sufficient after one widen: answer from the wider retrieval', async () => {
  let widened = 0
  const out = await sufficiencyLoop<R>({ first: { name: 'a', ok: false, score: 0.3 }, check, widen: async () => { widened++; return { name: 'b', ok: true, score: 0.7 } } })
  assert.equal(out.decision, 'answer')
  assert.equal(out.retrieval.name, 'b')
  assert.equal(widened, 1)
  assert.equal(out.extraRetrievals, 1)
})

test('ST5.04.02: insufficient twice: abstain, never a third retrieval', async () => {
  let widened = 0
  const out = await sufficiencyLoop<R>({ first: { name: 'a', ok: false, score: 0.3 }, check, widen: async () => { widened++; return { name: 'b', ok: false, score: 0.4 } } })
  assert.equal(out.decision, 'abstain')
  assert.equal(widened, 1)
  assert.equal(out.extraRetrievals, 1)
  assert.equal(out.retrieval.name, 'b', 'the closer retrieval is listed')
})

test('ST5.04.02: a widen that fails or cannot run: abstain with the first retrieval', async () => {
  const out = await sufficiencyLoop<R>({ first: { name: 'a', ok: false, score: 0.3 }, check, widen: async () => { throw new Error('qdrant down') } })
  assert.equal(out.decision, 'abstain')
  assert.equal(out.retrieval.name, 'a')
})

test('ST5.04 failure row: a check that throws counts as sufficient and is flagged', async () => {
  const out = await sufficiencyLoop<R>({ first: { name: 'a', ok: false, score: 0 }, check: () => { throw new Error('boom') }, widen: async () => null })
  assert.equal(out.decision, 'answer')
  assert.equal(out.flagged, 'sufficiency-check-failed')
})

const passages = [
  { score: 0.42, fileName: 'MDDA Building Bylaws 2025.pdf', page: 13, docStatus: 'notified', year: 2025 },
  { score: 0.4, fileName: 'MDDA Building Bylaws 2025.pdf', page: 14, docStatus: 'notified', year: 2025 },
  { score: 0.38, fileName: 'Draft_Bylaws_2017.pdf', section: '3.4.1' },
  { score: 0.35, fileName: 'UK Bylaws 2011.pdf', superseded: true, page: 22 },
  { score: 0.2, fileName: 'NBC 2016 Vol 1.pdf' },
]

test('ST5.04.02: informed abstention lists the closest 3 sources by document, page and status, and no figure', () => {
  const text = informedAbstention({ question: 'FAR for a 2,000 sq m hotel plot in Dehradun', searched: 'FAR hotel 2000 sq m', passages })
  assert.match(text, /do not settle this question/)
  assert.match(text, /MDDA Building Bylaws 2025\.pdf \(2025\), page 13, notified/)
  assert.match(text, /Draft_Bylaws_2017\.pdf, clause 3\.4\.1, draft, not in force/)
  assert.match(text, /UK Bylaws 2011\.pdf, page 22, superseded/)
  assert.doesNotMatch(text, /NBC 2016/, 'only three sources, one per document')
  assert.match(text, /not answer bylaw questions from general knowledge/)
  assert.equal(closestSources(passages).length, 3)
})

test('ST5.04.02: every informed abstention carries at least one in-scope source when passages exist', () => {
  for (let k = 1; k <= passages.length; k++) {
    const text = informedAbstention({ question: 'q', searched: 'q', passages: passages.slice(0, k) })
    assert.match(text, /Closest sources:\n- /)
  }
  assert.match(informedAbstention({ question: 'q', searched: 'q', passages: [] }), /No close source was found/)
})

test('ST5.04.02: Hindi question gets a Hindi abstention', () => {
  const text = informedAbstention({ question: 'देहरादून में होटल का एफएआर', searched: 'hotel FAR', passages })
  assert.match(text, /सबसे नज़दीकी स्रोत/)
  assert.match(text, /पृष्ठ 13/)
})
