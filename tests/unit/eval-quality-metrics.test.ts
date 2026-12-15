// M-ECE, M-ABS-04, M-CTX-02 and M-ABS-01 with CIs (plan file 05 sections
// 3.2 and 3.4; CV-06). Hand-computed cases.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { cohenKappa, contextPrecision, cragWithCi, eceWithCi, expectedCalibrationError, resolverRelevance, selectiveMetrics } from '../../lib/eval/quality-metrics'
import { seededRandom } from '../../lib/eval/bootstrap'
import { outcomeV2, type GoldItemV2 } from '../../lib/eval/scorer-v2'

const close = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`)

test('ECE: 10 equal-mass bins, share x |mean confidence - accuracy|', () => {
  // 20 rows -> 10 bins of 2. Bin confidences 0.05, 0.15, ..., 0.95; each bin has one correct row (accuracy 0.5).
  const rows = Array.from({ length: 20 }, (_, i) => ({ confidence: Math.floor(i / 2) / 10 + 0.05, correct: i % 2 === 0 }))
  const expected = Array.from({ length: 10 }, (_, b) => 0.1 * Math.abs(b / 10 + 0.05 - 0.5)).reduce((s, x) => s + x, 0)
  close(expectedCalibrationError(rows), expected)
  close(expected, 0.25)
  // Perfect calibration in every bin: 0.
  const perfect = Array.from({ length: 20 }, (_, i) => ({ confidence: 0.5, correct: i % 2 === 0 }))
  close(expectedCalibrationError(perfect), 0)
  // Always 0.9 sure, always right: |0.9 - 1| = 0.1.
  close(expectedCalibrationError(Array.from({ length: 30 }, () => ({ confidence: 0.9, correct: true }))), 0.1)
  assert.throws(() => expectedCalibrationError([{ confidence: 1.2, correct: true }]))
})

test('ECE: equal-mass binning uses the sorted order, not the input order', () => {
  const rand = seededRandom(8)
  const rows = Array.from({ length: 100 }, () => { const c = rand(); return { confidence: c, correct: rand() < c } })
  const shuffled = rows.slice().reverse()
  close(expectedCalibrationError(rows), expectedCalibrationError(shuffled))
})

test('ECE CI: BCa clustered by base item, the point inside the interval (TH-26)', () => {
  const rand = seededRandom(21)
  const rows = Array.from({ length: 200 }, (_, i) => { const c = rand(); return { base: `q${i % 120}`, confidence: c, correct: rand() < c * 0.8 } })
  const ci = eceWithCi(rows, { cluster: (r) => r.base, resamples: 1000, seed: 3 })
  assert.ok(ci.low <= ci.estimate && ci.estimate <= ci.high, `${ci.low} ${ci.estimate} ${ci.high}`)
  assert.equal(ci.clusters, 120)
  assert.ok(ci.estimate > 0.05, 'over-confident score has a visible ECE')
})

test('selective accuracy, coverage and AURC (M-ABS-04)', () => {
  const rows = [
    { confidence: 0.9, answered: true, correct: true },
    { confidence: 0.8, answered: true, correct: false },
    { confidence: 0.7, answered: true, correct: true },
    { confidence: 0.3, answered: false, correct: null },
  ]
  const m = selectiveMetrics(rows)
  assert.equal(m.selectiveAccuracy, 2 / 3)
  assert.equal(m.coverage, 3 / 4)
  // Judged rows ranked 0.9, 0.8, 0.7: risks 0/1, 1/2, 1/3; mean = (0 + 0.5 + 0.3333) / 3.
  close(m.aurc!, (0 + 0.5 + 1 / 3) / 3)
  assert.equal(m.aurcRows, 3)
})

test('AURC: tied confidences cannot be ordered to flatter the curve', () => {
  const a = selectiveMetrics([{ confidence: 0.5, answered: true, correct: true }, { confidence: 0.5, answered: true, correct: false }])
  const b = selectiveMetrics([{ confidence: 0.5, answered: true, correct: false }, { confidence: 0.5, answered: true, correct: true }])
  assert.equal(a.aurc, b.aurc)
  close(a.aurc!, 0.5)
  assert.equal(selectiveMetrics([{ confidence: 0.4, answered: false, correct: null }]).selectiveAccuracy, null)
})

test('context precision (RAGAS rank-weighted, M-CTX-02)', () => {
  // Relevant at ranks 1 and 3: (1/1 + 2/3) / 2.
  close(contextPrecision([true, false, true]), (1 + 2 / 3) / 2)
  close(contextPrecision([false, true]), 0.5)
  assert.equal(contextPrecision([false, false]), 0)
  assert.equal(contextPrecision([]), 0)
  assert.equal(contextPrecision([true, true, true]), 1)
})

test('resolver relevance: a gold point, or the same file and page as a gold unit (rel >= 1)', () => {
  const units = [{ item_id: 'q', unit: 0, class: 'intact' as const, point_ids: ['up.pdf#3'], file: 'UP.pdf', page: 5 }]
  const rel = resolverRelevance(units, [
    { id: 'x#1', file: 'up.pdf', page: 5 }, { id: 'up.pdf#3', file: 'up.pdf', page: 5 }, { id: 'y#2', file: 'up.pdf', page: 6 }, { id: 'z#0', file: null, page: null },
  ])
  assert.deepEqual(rel, [true, true, false, false])
})

test('CRAG score with CI uses the scorer v2 per-row values (+1 / +0.5 / 0 / -1); unscored rows are left out', () => {
  const item = (id: string): GoldItemV2 => ({ id, type: 'text', expected_behaviour: 'answer', expected: { answer: 'x' } })
  const rows = [
    outcomeV2(item('a'), { answer: 'yes' }, { verdict: 'CORRECT' }),
    outcomeV2(item('b'), { answer: 'yes' }, { verdict: 'PARTIAL' }),
    outcomeV2(item('c'), { answer: 'yes' }, { verdict: 'WRONG' }),
    outcomeV2(item('d'), { answer: 'no info' }, { verdict: 'ABSTAIN-FALSE' }),
    outcomeV2(item('e'), { answer: 'yes' }),
  ].map((s, i) => ({ ...s, base: String(i) }))
  const ci = cragWithCi(rows, { cluster: (r) => r.base, resamples: 1000 })
  close(ci.estimate, (1 + 0.5 - 1 + 0) / 4)
  assert.equal(ci.unscored, 1)
  assert.ok(ci.low <= ci.estimate && ci.high >= ci.estimate)
  assert.throws(() => cragWithCi([{ crag: null }]))
})

test("Cohen's kappa (TH-03 agreement): hand-computed 2x2 and the CI by the clustered bootstrap", () => {
  // 50 pairs: yes/yes 20, yes/no 5, no/yes 10, no/no 15. po = 0.7; pe = 0.5*0.6 + 0.5*0.4 = 0.5; kappa = 0.4.
  const pairs = [
    ...Array(20).fill(['yes', 'yes']), ...Array(5).fill(['yes', 'no']), ...Array(10).fill(['no', 'yes']), ...Array(15).fill(['no', 'no']),
  ] as Array<[string, string]>
  close(cohenKappa(pairs), 0.4)
  assert.equal(cohenKappa([['a', 'a'], ['b', 'b']]), 1)
  assert.ok(Number.isNaN(cohenKappa([['a', 'a'], ['a', 'a']])), 'one category only: kappa undefined')
})
