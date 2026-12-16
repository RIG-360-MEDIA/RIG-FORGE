// Plan ST1.04.03: threshold relax when empty, keep-best floor, timeout -> fused order + degraded,
// breaker opens and closes, MMR removes a near-duplicate.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { mmr, rerankGate, rerankInput, RerankBreaker, thresholdPolicy, type RerankClient } from '../../../lib/rag/v2/rerank-gate'
import { retrieveV2 } from '../../../lib/rag/v2/retrieve-v2'
import { v2Settings } from '../../../lib/rag/v2/settings'
import type { RetrievedUnit } from '../../../lib/rag/v2/types'
import { fakeDeps, pt } from './fake-qdrant'

const R = v2Settings({}).rerank

function unit(id: string, text: string, extra: Record<string, unknown> = {}): RetrievedUnit {
  const payload = { organizationId: 'o', server: 's', path: `/d/${id}.pdf`, fileName: `${id}.pdf`, chunkIndex: 0, text, ...extra }
  return { pointId: id, payload, textHash: id, docIds: [id], states: [], members: [payload], passes: ['unscoped'], scores: { fused: 1, final: 1 }, fusedRank: 1 }
}
const client = (scores: Array<number | null>, delayMs = 0): RerankClient => ({
  async rerank() { if (delayMs) await new Promise((r) => setTimeout(r, delayMs)); return scores },
})
const breaker = () => new RerankBreaker({ failures: 5, windowMs: 60_000, openMs: 60_000 })

test('threshold policy: keep >= T; none -> relax to 0.7 T; none -> best above the floor; else empty', () => {
  const s = { ...R, threshold: 0.5 }
  assert.deepEqual(thresholdPolicy([0.9, 0.2, 0.6], s, 'en'), { keep: [0, 2], threshold: 0.5, effective: 0.5, relaxed: 'none' })
  const relaxed = thresholdPolicy([0.36, 0.2], s, 'en')
  assert.equal(relaxed.relaxed, 'relaxed')
  assert.deepEqual(relaxed.keep, [0])
  assert.deepEqual(thresholdPolicy([0.2, 0.16, null], s, 'en'), { keep: [0], threshold: 0.5, effective: 0.15, relaxed: 'best-above-floor' })
  assert.equal(thresholdPolicy([0.1, 0.05], s, 'en').relaxed, 'empty')
})

test('per-language policy uses the language threshold', () => {
  const s = { ...R, policy: 'per-language' as const, threshold: 0.5, langThresholds: { hi: 0.2 } }
  assert.deepEqual(thresholdPolicy([0.3], s, 'hi').keep, [0])
  assert.deepEqual(thresholdPolicy([0.3], s, 'en').relaxed, 'best-above-floor')
})

test('timeout or error: fused order, degraded, no exception', async () => {
  const units = [unit('a', 'alpha'), unit('b', 'beta'), unit('c', 'gamma')]
  const slow = await rerankGate('q', units, 2, { ...R, timeoutMs: 20 }, client([0.9, 0.9, 0.9], 200), breaker())
  assert.deepEqual(slow.units.map((u) => u.pointId), ['a', 'b'])
  assert.equal(slow.degraded, true)
  assert.match(slow.reason!, /timed out/)
  const failing: RerankClient = { async rerank() { throw new Error('HTTP 502') } }
  const err = await rerankGate('q', units, 3, R, failing, breaker())
  assert.equal(err.degraded, true)
  assert.equal(err.units.length, 3)
})

test('the breaker opens after 5 failures in 60 s, lets one probe through after 60 s, and closes on success', () => {
  let now = 0
  const b = new RerankBreaker({ failures: 5, windowMs: 60_000, openMs: 60_000, now: () => now })
  for (let i = 0; i < 4; i++) { b.failure(); now += 1000 }
  assert.equal(b.state, 'closed')
  b.failure()
  assert.equal(b.state, 'open')
  assert.equal(b.allow(), false)
  now += 60_000
  assert.equal(b.state, 'half_open')
  assert.equal(b.allow(), true)
  assert.equal(b.allow(), false) // one probe at a time
  b.success()
  assert.equal(b.state, 'closed')
  // Failures spread over more than the window do not open it.
  for (let i = 0; i < 10; i++) { b.failure(); now += 20_000 }
  assert.equal(b.state, 'closed')
})

test('an open breaker skips the reranker (fused order, degraded)', async () => {
  let calls = 0
  const c: RerankClient = { async rerank(_q, p) { calls++; return p.map(() => 0.9) } }
  const b = breaker()
  for (let i = 0; i < 5; i++) b.failure()
  const r = await rerankGate('q', [unit('a', 'x')], 1, R, c, b)
  assert.equal(calls, 0)
  assert.equal(r.reason, 'breaker open')
})

test('MMR removes a near-duplicate the grouping missed', () => {
  const items = ['FAR for hotels is 2.0 on 18 m roads in the plains', 'FAR for hotels is 2.0 on 18 m roads in the plains area', 'Parking one ECS per 100 sq m for hotels']
  const picked = mmr(items, [0.95, 0.94, 0.8], (x) => x, 0.7, 2)
  assert.deepEqual(picked, [items[0], items[2]])
})

test('gate orders by reranker score and records the effective threshold', async () => {
  const units = [unit('a', 'alpha text one'), unit('b', 'beta text two'), unit('c', 'gamma text three')]
  const r = await rerankGate('q', units, 3, { ...R, threshold: 0.5 }, client([0.2, 0.9, 0.6]), breaker())
  assert.deepEqual(r.units.map((u) => u.pointId), ['b', 'c'])
  assert.equal(r.units[0]!.scores.rerank, 0.9)
  assert.equal((r.event.data as { effective: number }).effective, 0.5)
})

test('reranker input: bare text, or title + heading + text', () => {
  const u = unit('UK_Bylaws_2022', '3.2.4 Residential plotted\nFAR 1.75', { clausePath: '3.2.4' })
  assert.equal(rerankInput(u, 'bare'), '3.2.4 Residential plotted\nFAR 1.75')
  assert.equal(rerankInput(u, 'titled'), 'UK Bylaws 2022 | 3.2.4\n3.2.4 Residential plotted\nFAR 1.75')
})

test('killing the reranker during retrieval completes with fused order (degraded share reported)', async () => {
  const dead: RerankClient = { async rerank() { throw new Error('connection refused') } }
  const { deps } = fakeDeps([pt('a', [1, 0, 0, 0], { path: '/a.pdf', text: 'FAR 1.5' }, [1]), pt('b', [0.5, 0, 0, 0], { path: '/b.pdf', text: 'FAR 2.0' }, [1])], { rerank: dead })
  const r = await retrieveV2({ organizationId: 'trijya', question: 'FAR', limit: 5, settings: { collection: 'trijya_bylaws_e5', rerankGate: true } }, deps)
  assert.deepEqual(r.units.map((u) => u.pointId), ['a', 'b'])
  assert.equal(r.degraded, true)
  assert.ok(r.degradedReasons.some((x) => x.startsWith('reranker')))
  assert.equal(r.coverage.source, 'matcher') // FAR is a constrained question: the matcher decides coverage
})

test('with the gate on, coverage comes from the reranker max score against T', async () => {
  const { deps } = fakeDeps([pt('a', [1, 0, 0, 0], { path: '/a.pdf', text: 'FAR 1.5 for hotels' }, [1])], { rerank: client([0.2]) })
  const r = await retrieveV2({ organizationId: 'trijya', question: 'FAR for a hotel on a 500 sq m plot', limit: 5, settings: { collection: 'trijya_bylaws_e5', rerankGate: true, rerank: { threshold: 0.5 } } }, deps)
  assert.equal(r.coverage.source, 'rerank')
  assert.equal(r.coverage.covered, false)
  assert.equal(r.units.length, 1) // kept by the floor, but not "covered"
})

test('T1 adjust: the threshold reads the raw reranker score, the order reads the adjusted score', async () => {
  const units = [unit('old', 'older edition text'), unit('cur', 'current edition text'), unit('low', 'barely relevant')]
  const scores = client([0.9, 0.7, 0.2])
  const halveOld = (u: RetrievedUnit, s: number) => (u.pointId === 'old' ? s * 0.5 : s)
  const plain = await rerankGate('q', units, 3, { ...R, threshold: 0.3 }, scores, breaker())
  assert.deepEqual(plain.units.map((u) => u.pointId), ['old', 'cur'])
  const adjusted = await rerankGate('q', units, 3, { ...R, threshold: 0.3 }, scores, breaker(), halveOld)
  // 'low' stays out (raw 0.2 < T), 'old' (raw 0.9 passes T) now ranks after 'cur' (0.45 < 0.7).
  assert.deepEqual(adjusted.units.map((u) => u.pointId), ['cur', 'old'])
  assert.equal(adjusted.units[1]!.scores.rerank, 0.9)
  assert.equal(adjusted.units[1]!.scores.final, 0.45)
})
