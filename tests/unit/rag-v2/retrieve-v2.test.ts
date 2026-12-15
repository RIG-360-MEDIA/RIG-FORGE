// Plan S1.03 end to end on a fixture index: scope (RT3-14), no drops, grouping, degradation,
// collection resolved once, editions, flag routing and the unchanged prompt.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { retrieveV2 } from '../../../lib/rag/v2/retrieve-v2'
import { retrievalV2Enabled, v2Settings, contextV2Enabled, absenceRewriteEnabled } from '../../../lib/rag/v2/settings'
import { asksForHistoryV2, reserveEditionSlots } from '../../../lib/rag/v2/versions-v2'
import { buildAnswerMessages, type RagRetrieval } from '../../../lib/rag/answer'
import { fakeDeps, pt, type FixturePoint } from './fake-qdrant'

const S = { collection: 'trijya_bylaws_e5', pool: 50 }
const BIS = 'Parking for hospitals: one equivalent car space for every 100 sq m of floor area, plus ambulance parking as per Table 9.'

function index(): FixturePoint[] {
  return [
    pt('mp-verified', [0.99, 0, 0, 0], { path: '/bylaws/MP/Bhopal bylaws.pdf', text: 'Madhya Pradesh: FAR for hotels is 2.0 on roads above 18 m.', jurisdictionState: 'Madhya Pradesh', jurisdictionStateVerified: true, docId: 'mp' }, [1]),
    pt('dehradun-wrong-tag', [0.97, 0, 0, 0], { path: '/utility data/bye laws/MP 2041 Dehradun.pdf', text: 'Master Plan 2041 Dehradun: hotel FAR 1.8 on 18 m roads.', jurisdictionState: 'Madhya Pradesh', docId: 'ddn' }, [1, 2]),
    pt('uk', [0.8, 0, 0, 0], { path: '/bylaws/Uttarakhand/UK bylaws 2022.pdf', text: 'Uttarakhand Building Bye-laws 2022: FAR for hotels 1.75.', jurisdictionState: 'Uttarakhand', jurisdictionStateVerified: true, docId: 'uk', status: 'notified', year: 2022, familyId: 'ukfam', latestInFamily: true }, [2]),
    pt('uk-old', [0.85, 0, 0, 0], { path: '/bylaws/Uttarakhand/UK bylaws 2011.pdf', text: 'Uttarakhand Building Bye-laws 2011: FAR for hotels 1.5.', jurisdictionState: 'Uttarakhand', jurisdictionStateVerified: true, docId: 'ukold', status: 'superseded', superseded: true, year: 2011, familyId: 'ukfam', latestInFamily: false }, [2]),
    pt('swm', [0.3, 0, 0, 0], { path: '/bylaws/Central/SWM 2016.pdf', text: 'Solid Waste Management Rules 2016: segregation at source.', docType: 'national_code', docId: 'swm' }, [3]),
    // A passage with no topic words at all: v1's matcher would drop it, v2 must not.
    pt('no-topic-words', [0.6, 0, 0, 0], { path: '/bylaws/Uttarakhand/Annex.pdf', text: 'Annexure 4, column 3: 1.75 for category H-2 premises.', jurisdictionState: 'Uttarakhand', docId: 'annex' }, []),
    ...Array.from({ length: 12 }, (_, i) => pt(`bis${i}`, [0.9, 0, 0, 0], { path: `/bylaws/S${i}/Final Standardized Development and Building Regulations.pdf`, text: BIS, jurisdictionState: i === 3 ? 'Jammu and Kashmir' : `State ${i}`, docType: 'model_regulation', docId: `bis${i}` }, [4])),
  ]
}

test('RT3-14: with Uttarakhand chosen, a verified MP document is absent from the FUSED list; the unverified wrong tag is present', async () => {
  const { deps, requests } = fakeDeps(index())
  const r = await retrieveV2({ organizationId: 'trijya', question: 'FAR for a hotel', limit: 50, state: 'Uttarakhand', settings: S }, deps)
  const ids = r.units.flatMap((u) => u.members.map((m) => m.docId))
  assert.ok(!ids.includes('mp'))
  assert.ok(ids.includes('ddn'))
  // Every request (scoped and unscoped, dense and sparse) carries the access filter and the exclusion.
  assert.ok(requests.length >= 4)
  for (const { request } of requests) {
    const f = request.filter as { must: unknown[]; must_not: unknown[] }
    assert.deepEqual(f.must[0], { key: 'organizationId', match: { value: 'trijya' } })
    assert.equal(f.must_not.length, 1)
    assert.ok(!JSON.stringify(request).includes('score_threshold'))
  }
})

test('nothing is dropped for missing topic words (RC-A1): the candidate stays in the units', async () => {
  const { deps } = fakeDeps(index())
  const r = await retrieveV2({ organizationId: 'trijya', question: 'What is the FAR for a hotel on a 1000 sq m plot?', limit: 50, settings: S }, deps)
  assert.ok(r.units.some((u) => u.payload.docId === 'annex'))
})

test('copies count once: 12 BIS copies are one unit; a question naming J&K gets the J&K copy', async () => {
  const { deps } = fakeDeps(index())
  const r = await retrieveV2({ organizationId: 'trijya', question: 'parking for a model hospital in Jammu and Kashmir', limit: 50, settings: S }, deps)
  const bis = r.units.filter((u) => u.payload.docType === 'model_regulation')
  assert.equal(bis.length, 1)
  assert.equal(bis[0]!.docIds.length, 12)
  assert.equal(bis[0]!.payload.jurisdictionState, 'Jammu and Kashmir')
})

test('the collection or alias is resolved once per request; a missing one fails closed', async () => {
  const { deps, requests, resolved } = fakeDeps([], { collections: { col_a: index(), col_b: [] }, aliases: { bylaws_live: 'col_a' } })
  const r = await retrieveV2({ organizationId: 'trijya', question: 'FAR', limit: 5, settings: { collection: 'bylaws_live' } }, deps)
  assert.equal(r.collection, 'col_a')
  assert.deepEqual(resolved, ['bylaws_live'])
  assert.ok(requests.every((x) => x.collection === 'col_a'))
  await assert.rejects(retrieveV2({ organizationId: 'trijya', question: 'FAR', limit: 5, settings: { collection: 'nope_live' } }, deps), /unavailable/)
})

test('empty collection: no units, no error; k larger than the pool returns what there is', async () => {
  const { deps } = fakeDeps([])
  const r = await retrieveV2({ organizationId: 'trijya', question: 'FAR', limit: 8, settings: S }, deps)
  assert.equal(r.units.length, 0)
  const two = fakeDeps(index().slice(0, 2)).deps
  assert.equal((await retrieveV2({ organizationId: 'trijya', question: 'FAR', limit: 100, settings: S }, two)).units.length, 2)
})

test('sparse encoder down or sparse search failing: dense results, degraded and flagged', async () => {
  for (const o of [{ sparseFails: true }, { sparseSearchFails: true }]) {
    const { deps } = fakeDeps(index(), o)
    const r = await retrieveV2({ organizationId: 'trijya', question: 'FAR for a hotel', limit: 5, settings: S }, deps)
    assert.ok(r.units.length > 0)
    assert.equal(r.degraded, true)
    assert.ok(r.degradedReasons[0]!.includes('sparse'))
  }
})

test('older editions are penalised unless the question asks for history; history keeps both editions', async () => {
  const { deps } = fakeDeps(index())
  const now = await retrieveV2({ organizationId: 'trijya', question: 'FAR for a hotel in Uttarakhand', limit: 50, settings: S }, deps)
  const rank = (r: typeof now, id: string) => r.units.findIndex((u) => u.payload.docId === id)
  assert.ok(rank(now, 'uk') < rank(now, 'ukold'))
  const hist = await retrieveV2({ organizationId: 'trijya', question: 'How has the hotel FAR changed from the previous edition in Uttarakhand?', limit: 3, settings: S }, deps)
  const ids = hist.units.map((u) => u.payload.docId)
  assert.ok(ids.includes('uk') && ids.includes('ukold'), ids.join(','))
})

test('"vs" between two places is not a history question; between editions it is', () => {
  assert.equal(asksForHistoryV2('FAR in Dehradun vs Lucknow for a hotel'), false)
  assert.equal(asksForHistoryV2('Open parking vs basement parking ECS in Uttar Pradesh compared to the previous edition'), true)
  assert.equal(asksForHistoryV2('What changed from the 2011 bye-laws?'), true)
})

test('reserveEditionSlots keeps order and replaces the lowest-ranked units', () => {
  const u = (id: string, fam: string | null, older = false) => ({ pointId: id, payload: { docId: id, familyId: fam, superseded: older, latestInFamily: !older } }) as never
  const ranked = [u('a', 'f'), u('b', null), u('c', null), u('d', 'f', true)]
  assert.deepEqual(reserveEditionSlots(ranked, 3).map((x: { pointId: string }) => x.pointId), ['a', 'b', 'd'])
})

test('flags: everything off when set off; context v2 and absence rewrite need RAG_RETRIEVAL_V2', () => {
  // Set off explicitly: since S1.08 the B1 switches default to config/flags.json, not to "unset = off".
  const B1_OFF = { RAG_RETRIEVAL_V2: '0', RAG_RERANK_GATE: '0', RAG_CONTEXT_V2: '0' }
  assert.equal(retrievalV2Enabled(B1_OFF), false)
  const s = v2Settings(B1_OFF)
  assert.deepEqual([s.retrievalV2, s.rerankGate, s.contextV2, s.absenceRewrite], [false, false, false, false])
  assert.deepEqual([s.pool, s.rrfK, s.unscopedWeight, s.unverifiedOtherStatePenalty, s.matchBoost, s.rerank.timeoutMs, s.rerank.mmrLambda], [150, 60, 0.5, 0.5, 0, 3000, 0.7])
  assert.deepEqual(s.softBoosts, { state: 0, city: 0, docType: 0, status: 0, recency: 0 })
  assert.equal(contextV2Enabled({ ...B1_OFF, RAG_CONTEXT_V2: '1' }), false)
  assert.equal(contextV2Enabled({ RAG_CONTEXT_V2: '1', RAG_RETRIEVAL_V2: '1' }), true)
  assert.equal(absenceRewriteEnabled({ ...B1_OFF, RAG_ABSENCE_REWRITE: '1' }), false)
  // Experiments choose settings per call, over the environment.
  assert.equal(v2Settings({ RAG_POOL: '100' }, { pool: 200, rerank: { threshold: 0.4 } }).pool, 200)
  assert.equal(v2Settings({}, { rerank: { threshold: 0.4 } }).rerank.mmrLambda, 0.7)
  assert.equal(v2Settings({ RAG_FUSION: 'dbsf', RAG_SOFT_BOOSTS: '{"state":0.2,"bad":"x"}' }).softBoosts.state, 0.2)
  assert.equal(v2Settings({ RAG_POOL: 'abc' }).pool, 150)
})

test('the prompt on the v2 path is byte-identical to v1 apart from the passages; the caution line follows coverage', () => {
  const r: RagRetrieval = { source: 'bylaws', query: 'FAR for a hotel on a 1000 sq m plot', requirement: 'FAR (hotel) for a 1,000 sq m plot', allMatched: true, passages: [] }
  const before = buildAnswerMessages(r, r.query, [], 'Trijya')[0]!.content as string
  process.env.RAG_RETRIEVAL_V2 = '1'
  try {
    const after = buildAnswerMessages(r, r.query, [], 'Trijya')[0]!.content as string
    assert.equal(after, before)
    const low = buildAnswerMessages({ ...r, allMatched: false }, r.query, [], 'Trijya')[0]!.content as string
    assert.ok(low.includes('IMPORTANT: no passage covers'))
    assert.ok(!after.includes('IMPORTANT: no passage covers'))
  } finally {
    delete process.env.RAG_RETRIEVAL_V2
  }
})
