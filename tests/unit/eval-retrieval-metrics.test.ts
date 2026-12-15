// Passage-level retrieval metrics on resolved gold (05 section 3.1, plan ST0.04.03):
// hand-computed cases. Copies are credited once; text-absent units stay in the denominator.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  allEvidenceRecallAtK, contextRecall, documentRecallAtK, duplicateShareAtK, evidenceRecallAtK, isEmptyResult, mrrAtK, ndcgAtK,
  stageMetrics, type Candidate, type GoldUnit,
} from '../../lib/eval/retrieval-metrics'
import type { ResolvedRow } from '../../lib/eval/resolved-gold'

const unit = (n: number, point_ids: string[], extra: Partial<GoldUnit> = {}): GoldUnit =>
  ({ item_id: 'q1', unit: n, class: point_ids.length ? 'intact' : 'text-absent', point_ids, file: 'up.pdf', page: 5, ...extra })
const c = (id: string, extra: Partial<Candidate> = {}): Candidate => ({ id, file: 'other.pdf', page: 1, ...extra })
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-4, `${a} vs ${b}`)

test('M-RET-01 multi-evidence recall: one of two units in top k = 1/2; all-evidence = 0', () => {
  const units = [unit(0, ['g1']), unit(1, ['g2'])]
  const ranked = [c('x'), c('g1'), c('y')]
  assert.equal(evidenceRecallAtK(units, ranked, 5), 0.5)
  assert.equal(allEvidenceRecallAtK(units, ranked, 5), 0)
  assert.equal(evidenceRecallAtK(units, ranked, 1), 0)
  assert.equal(allEvidenceRecallAtK(units, [c('g2'), c('g1')], 2), 1)
})

test('M-RET-01 a text-absent unit is a miss that stays in the denominator', () => {
  const units = [unit(0, []), unit(1, ['g2'])]
  assert.equal(evidenceRecallAtK(units, [c('g2')], 10), 0.5)
  assert.equal(evidenceRecallAtK([unit(0, [])], [c('g2')], 10), 0)
})

test('M-RET-03 MRR@100: 1/rank of the first gold point; 0 when absent', () => {
  const units = [unit(0, ['g1'])]
  close(mrrAtK(units, [c('a'), c('b'), c('g1')], 100), 1 / 3)
  assert.equal(mrrAtK(units, [c('a'), c('b')], 100), 0)
  assert.equal(mrrAtK(units, [c('a'), c('g1')], 1), 0)
})

test('M-RET-02 nDCG@10 credits a copy cluster once', () => {
  const units = [unit(0, ['g1', 'g1copy'], { clusters: { g1: 'h1', g1copy: 'h1' } })]
  close(ndcgAtK(units, [c('g1copy'), c('g1'), c('z')], 10), 1)
  close(ndcgAtK(units, [c('z'), c('g1')], 10), 3 / Math.log2(3) / 3)
})

test('M-RET-02 nDCG@10 grades a same-page passage 1', () => {
  const units = [unit(0, ['g1'])]
  const ranked = [c('p', { file: 'up.pdf', page: 5 }), c('g1')]
  close(ndcgAtK(units, ranked, 10), (1 + 3 / Math.log2(3)) / (3 + 1 / Math.log2(3)))
  assert.equal(ndcgAtK([unit(0, [])], ranked, 10), 0)
})

test('M-RET-04, M-RET-05, M-RET-07', () => {
  assert.equal(documentRecallAtK(['up.pdf'], [c('a'), c('b', { file: 'up.pdf' })], 2), 1)
  assert.equal(documentRecallAtK(['up.pdf'], [c('a'), c('b', { file: 'up.pdf' })], 1), 0)
  assert.equal(duplicateShareAtK([c('a', { hash: 'h1' }), c('b', { hash: 'h2' }), c('c', { hash: 'h1' }), c('d', { hash: 'h3' })], 10), 1 / 4)
  assert.equal(isEmptyResult([]), true)
  assert.equal(isEmptyResult([c('a')]), false)
})

test('M-CTX-01 context recall uses every passage in the prompt', () => {
  const units = [unit(0, ['g1']), unit(1, ['g2'])]
  assert.equal(contextRecall(units, Array.from({ length: 12 }, (_, i) => c(i === 11 ? 'g2' : `x${i}`))), 0.5)
})

test('stageMetrics: one row of metrics per stage', () => {
  const units = [unit(0, ['g1'])]
  const m = stageMetrics(units, ['up.pdf'], { retrieved: [c('x'), c('g1')], 'final-context': [c('g1')] })
  assert.equal(m.retrieved!.recall['5'], 1)
  close(m.retrieved!.mrr100, 0.5)
  assert.equal(m['final-context']!.contextRecall, 1)
  assert.equal(m.retrieved!.depth, 2)
})

test('harness join: resolved rows keyed by path#chunkIndex, clusters kept, text-absent kept', async () => {
  const { unitsByItem, candidateOf } = await import('../../lib/eval/resolved-gold')
  const rows: ResolvedRow[] = [
    { item_id: 'q1', unit: 0, class: 'intact', point_ids: ['u1', 'u2'], point_keys: ['/a/up.pdf#4', '/b/copy.pdf#4'], clusters: { u1: 'h', u2: 'h' }, file: 'up.pdf', page: 5 },
    { item_id: 'q1', unit: 1, class: 'text-absent', point_ids: [], point_keys: [], clusters: {}, file: 'up.pdf', page: 9 },
  ]
  const m = unitsByItem(rows)
  const units = m.get('q1')!
  assert.equal(units.length, 2)
  assert.deepEqual(units[0]!.point_ids, ['/a/up.pdf#4', '/b/copy.pdf#4'])
  assert.equal(units[0]!.clusters!['/b/copy.pdf#4'], 'h')
  const cand = candidateOf({ path: '/A/up.pdf', fileName: 'up.pdf', chunkIndex: 4, page: 5, text: 'x' })
  assert.equal(cand.id, '/a/up.pdf#4')
  assert.equal(evidenceRecallAtK(units, [cand], 1), 0.5)
})
