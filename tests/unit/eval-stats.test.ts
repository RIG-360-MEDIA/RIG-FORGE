// Statistics library for the gates (plan file 05 section 7, CV-06). Every
// example number the plan quotes is recomputed here; reference values not in
// the plan come from scipy 1.16 (stats.binomtest, stats.bootstrap).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  binomQuantile, holm, mcnemarDetectable, mcnemarExact, mcnemarExactDetectable, mcnemarOneSided, mcnemarOneSidedRejectRate,
  mcnemarSampleSize, newcombePaired, nonInferiorityPower, tangoPaired, nonInferioritySampleSize, normalCdf, normalQuantile, pairedNonInferiority,
  quantileCi, quantileCiRanks, twoProportionPower, twoProportionShiftTest, wilson,
} from '../../lib/eval/stats'
import { bcaBootstrap, meanCi, pooledRatioCi, seededRandom, signFlipTest } from '../../lib/eval/bootstrap'

const close = (a: number, b: number, tol: number, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} vs ${b} (tol ${tol})`)
const pct = (x: number, d: number) => Number((x * 100).toFixed(d))

test('normal CDF and quantile agree with scipy', () => {
  close(normalQuantile(0.975), 1.959963984540054, 1e-9)
  close(normalQuantile(0.95), 1.6448536269514722, 1e-9)
  close(normalQuantile(0.8), 0.8416212335729143, 1e-9)
  close(normalQuantile(1e-6), -4.753424308822899, 1e-8)
  close(normalCdf(1.96), 0.9750021048517795, 1e-12)
  close(normalCdf(-3), 0.0013498980316301, 1e-12)
  close(normalCdf(0), 0.5, 1e-15)
})

test('Wilson bounds quoted in 05 section 7 (and 3.4, 3.5)', () => {
  const up = (k: number, n: number, d = 1) => pct(wilson(k, n).high, d)
  const lo = (k: number, n: number, d = 1) => pct(wilson(k, n).low, d)
  assert.equal(up(1, 150), 3.7)
  assert.equal(up(2, 150), 4.7)
  assert.equal(up(3, 300), 2.9)
  assert.equal(up(0, 300, 2), 1.26)
  assert.equal(up(1, 620, 2), 0.91)
  assert.equal(up(3, 1000, 2), 0.88)
  assert.equal(up(4, 1000, 2), 1.02)
  assert.equal(up(0, 48), 7.4)
  assert.equal(up(0, 600, 2), 0.64)
  assert.equal(lo(333, 336), 97.4)
  assert.equal(lo(330, 336), 96.2)
  assert.equal(lo(36, 40), 76.9)
  assert.equal(lo(52, 60), 75.8)
  // Noise rule: 6/100 gives 2.8-12.5%; shelf per-entry bounds 0/8 = 32.4%, 0/3 = 56.1%.
  assert.deepEqual([lo(6, 100), up(6, 100)], [2.8, 12.5])
  assert.equal(up(0, 8), 32.4)
  assert.equal(up(0, 3), 56.1)
  assert.throws(() => wilson(1, 0))
  assert.throws(() => wilson(5, 4))
})

test('exact McNemar two-sided and one-sided match scipy binomtest', () => {
  close(mcnemarExact(10, 2), 0.03857421875, 1e-12)
  close(mcnemarOneSided(10, 2), 0.019287109375, 1e-12)
  close(mcnemarExact(3, 12), 0.03515625, 1e-12)
  close(mcnemarOneSided(3, 12), 0.996307373046875, 1e-12)
  close(mcnemarExact(30, 12), 0.007915897334896727, 1e-12)
  close(mcnemarOneSided(30, 12), 0.003957948667448363, 1e-12)
  assert.equal(mcnemarExact(5, 5), 1)
  assert.equal(mcnemarExact(0, 0), 1)
  assert.equal(mcnemarOneSided(0, 0), 1)
  assert.throws(() => mcnemarExact(-1, 2))
})

test('Holm step-down: TH-28(a) levels 0.05/4, 0.05/3, 0.05/2, 0.05', () => {
  // 0.012 <= 0.0125 rejects; 0.02 > 0.0167 stops, so 0.03 and 0.04 are kept even though each is < 0.05.
  const r = holm([0.03, 0.012, 0.04, 0.02])
  assert.deepEqual(r.reject, [false, true, false, false])
  close(r.adjusted[1]!, 0.048, 1e-12)
  close(r.adjusted[3]!, 0.06, 1e-12)
  close(r.adjusted[0]!, 0.06, 1e-12)
  close(r.adjusted[2]!, 0.06, 1e-12)
  assert.deepEqual(holm([0.001, 0.01, 0.02, 0.04]).reject, [true, true, true, true])
  assert.deepEqual(holm([]).reject, [])
})

test('order-statistic CI of p95 (M-OPS-01): n = 300 -> 277th..293rd (96.7%); n = 1,053 -> 986th..1,015th (96.0%)', () => {
  const a = quantileCiRanks(300)
  assert.deepEqual([a.lower, a.upper, pct(a.coverage, 1)], [277, 293, 96.7])
  const b = quantileCiRanks(1053)
  assert.deepEqual([b.lower, b.upper, pct(b.coverage, 1)], [986, 1015, 96.0])
  // Too few requests: the upper bound does not exist.
  assert.equal(quantileCiRanks(20).upper, null)
  const lat = Array.from({ length: 300 }, (_, i) => i + 1)
  const q = quantileCi(lat.slice().reverse())
  assert.deepEqual([q.value, q.low, q.high], [285, 277, 293])
})

test('TH-28 invented-figure count c(m) = 95th percentile of Binomial(m, 1/620): 2 for m 300-450, 3 for 624', () => {
  assert.equal(binomQuantile(0.95, 300, 1 / 620), 2)
  assert.equal(binomQuantile(0.95, 450, 1 / 620), 2)
  assert.equal(binomQuantile(0.95, 624, 1 / 620), 3)
})

test('05 section 7.1 McNemar n table (two-sided 0.05, power 0.80)', () => {
  const table: Record<string, number[]> = {
    '0.25': [783, 543, 305, 194, 134, 85],
    '0.3': [940, 652, 366, 234, 162, 103],
    '0.35': [1097, 761, 427, 273, 189, 120],
  }
  const ds = [0.05, 0.06, 0.08, 0.1, 0.12, 0.15]
  for (const [pd, row] of Object.entries(table)) assert.deepEqual(ds.map((d) => mcnemarSampleSize(Number(pd), d)), row, `p_d ${pd}`)
})

test('smallest detectable change with 420 items: 6.1 / 6.8 / 7.5 (formula), 6.3 / 7.0 / 7.7 (exact McNemar)', () => {
  assert.deepEqual([0.2, 0.25, 0.3].map((pd) => pct(mcnemarDetectable(420, pd), 1)), [6.1, 6.8, 7.5])
  assert.deepEqual([0.2, 0.25, 0.3].map((pd) => pct(mcnemarExactDetectable(420, pd), 1)), [6.3, 7.0, 7.7])
})

test('non-inferiority n and power (05 section 7.1; TH-12, TH-28, TH-30)', () => {
  assert.equal(nonInferioritySampleSize(0.1, 0.04), 387)
  assert.equal(nonInferioritySampleSize(0.3, 0.08), 290)
  assert.deepEqual([0.1, 0.15, 0.2, 0.25].map((pd) => nonInferioritySampleSize(pd, 0.05)), [248, 371, 495, 619])
  const pw = (n: number, pds: number[], m: number) => pds.map((pd) => Number(nonInferiorityPower(n, pd, m).toFixed(2)))
  assert.deepEqual(pw(300, [0.1, 0.15, 0.2, 0.25], 0.05), [0.86, 0.72, 0.61, 0.53])
  assert.deepEqual(pw(140, [0.2, 0.15, 0.1], 0.1), [0.84, 0.92, 0.98])
  assert.deepEqual(pw(140, [0.03, 0.05, 0.1], 0.05), [0.96, 0.84, 0.59])
})

test('TH-20 power 0.83 (280 FRESH vs 420 tranche) and 0.76 (200), 10-point drop from 55% (unpooled one-sided z)', () => {
  assert.equal(Number(twoProportionPower(420, 0.55, 280, 0.45).toFixed(2)), 0.83)
  assert.equal(Number(twoProportionPower(420, 0.55, 200, 0.45).toFixed(2)), 0.76)
})

test('TH-20 test: FRESH lower than the tranche by more than 10 points (one-sided z, unpooled)', () => {
  // Tranche 300/420 = 71.4%, FRESH 150/280 = 53.6%: drop 17.9 points; z = (0.1786 - 0.10) / se.
  const r = twoProportionShiftTest(300, 420, 150, 280, 0.1)
  const p1 = 300 / 420, p2 = 150 / 280
  const se = Math.sqrt((p1 * (1 - p1)) / 420 + (p2 * (1 - p2)) / 280)
  close(r.diff, p1 - p2, 1e-12)
  close(r.p, 1 - normalCdf((p1 - p2 - 0.1) / se), 1e-12)
  assert.ok(r.p < 0.05)
  // A 5-point drop is not "more than 10 points".
  assert.ok(twoProportionShiftTest(300, 420, 186, 280, 0.1).p > 0.5)
})

test('TH-29 one-sided exact McNemar, n = 80, p < 0.01: false signal 0.28 / 0.46 / 0.59 / 0.59%, power 0.73 / 0.50 (15 points)', () => {
  assert.deepEqual([0.1, 0.2, 0.3, 0.4].map((pd) => pct(mcnemarOneSidedRejectRate(80, pd, 0, 0.01), 2)), [0.28, 0.46, 0.59, 0.59])
  assert.deepEqual([0.2, 0.3].map((pd) => Number(mcnemarOneSidedRejectRate(80, pd, 0.15, 0.01).toFixed(2))), [0.73, 0.5])
  assert.equal(Number(mcnemarOneSidedRejectRate(80, 0.3, 0.2, 0.01).toFixed(2)), 0.83)
})

test('Newcombe paired CI (method 10) brackets the difference, mirrors when arms swap, and narrows with n', () => {
  const t = { a: 20, b: 15, c: 5, d: 60 }
  const ci = newcombePaired(t)
  close(ci.p, 0.1, 1e-12)
  assert.ok(ci.low < 0.1 && ci.high > 0.1 && ci.low > 0, `${ci.low}..${ci.high}`)
  const sw = newcombePaired({ a: 20, b: 5, c: 15, d: 60 })
  close(sw.low, -ci.high, 1e-12)
  close(sw.high, -ci.low, 1e-12)
  const big = newcombePaired({ a: 200, b: 150, c: 50, d: 600 })
  assert.ok(big.high - big.low < ci.high - ci.low)
  // Identical arms: the interval is a little band around 0.
  const same = newcombePaired({ a: 10, b: 0, c: 0, d: 90 })
  assert.equal(same.p, 0)
  assert.ok(same.low <= 0 && same.high >= 0)
})

test('Tango score CI: at 0 it is the McNemar z, so 0 is outside exactly when the asymptotic McNemar test rejects', () => {
  for (const [b, c] of [[10, 2], [12, 5], [9, 3], [20, 9], [7, 7], [30, 12], [0, 6]] as const) {
    const ci = tangoPaired({ a: 40, b, c, d: 150 })
    const z = Math.abs(b - c) / Math.sqrt(b + c)
    assert.equal(ci.low > 0 || ci.high < 0, z > 1.959963984540054, `b ${b} c ${c}: ${ci.low}..${ci.high}, z ${z}`)
    close(ci.p, (b - c) / (40 + b + c + 150), 1e-12)
  }
  // Agrees with Newcombe method 10 to within a point at this size; mirrors when the arms swap.
  const t = tangoPaired({ a: 30, b: 12, c: 15, d: 243 }), nw = newcombePaired({ a: 30, b: 12, c: 15, d: 243 })
  close(t.low, nw.low, 0.01, 'low')
  close(t.high, nw.high, 0.01, 'high')
  const sw = tangoPaired({ a: 30, b: 15, c: 12, d: 243 })
  close(sw.low, -t.high, 1e-9)
  close(sw.high, -t.low, 1e-9)
  const zero = tangoPaired({ a: 5, b: 0, c: 0, d: 95 })
  assert.ok(zero.low < 0 && zero.high > 0 && zero.high < 0.05, `${zero.low}..${zero.high}`)
})

test('paired non-inferiority: PASS when the one-sided 95% upper bound of the increase is below the margin', () => {
  // 300 items, 12 newly wrong, 15 fixed: difference -1 point, upper bound well under 5 points.
  const ok = pairedNonInferiority({ a: 30, b: 12, c: 15, d: 243 }, 0.05)
  assert.equal(ok.pass, true)
  close(ok.diff, -0.01, 1e-12)
  assert.ok(ok.upper > ok.diff && ok.upper < 0.05)
  // 30 newly wrong, 15 fixed: +5 points; the bound is above the margin.
  const bad = pairedNonInferiority({ a: 30, b: 30, c: 15, d: 225 }, 0.05)
  assert.equal(bad.pass, false)
  assert.equal(ok.method, 'tango')
  assert.equal(pairedNonInferiority({ a: 30, b: 12, c: 15, d: 243 }, 0.05, 0.05, 'newcombe').pass, true)
  assert.throws(() => pairedNonInferiority({ a: 1, b: 1, c: 1, d: 1 }, 5))
})

// ── Bootstrap ───────────────────────────────────────────────────────────────

const X = [0.7075, 1.0252, 0.5685, 0.8951, 0.2065, 3.3836, 0.0098, 2.8092, 0.5753, 0.3005, 0.5411, 0.3121, 0.8998, 1.0737, 1.8843, 0.2221, 3.1447,
  0.7359, 0.3484, 0.8836, 0.0751, 0.06, 1.2236, 0.7729, 2.196, 0.4752, 0.5213, 1.1808, 0.5265, 0.0222, 0.2933, 1.0143, 0.6347, 1.3966, 0.0083,
  0.9038, 0.2503, 0.3556, 3.0749, 1.4044]

test('BCa CI of a skewed mean matches scipy bootstrap(method="BCa") within Monte Carlo error', () => {
  // scipy 1.16, 20,000 resamples: mean 0.92292, BCa 0.69543 to 1.24716 (percentile 0.66844 to 1.20787).
  const ci = meanCi(X, (x) => x, { resamples: 20000, seed: 11 })
  close(ci.estimate, 0.9229175, 1e-9)
  close(ci.low, 0.6954, 0.02, 'low')
  close(ci.high, 1.2472, 0.025, 'high')
  assert.ok(ci.acceleration > 0, 'right-skewed data has positive acceleration')
  assert.equal(ci.method, 'BCa')
  assert.equal(ci.clusters, 40)
})

test('bootstrap is deterministic for a seed and records it', () => {
  const a = meanCi(X, (x) => x, { seed: 5, resamples: 2000 })
  const b = meanCi(X, (x) => x, { seed: 5, resamples: 2000 })
  assert.deepEqual(a, b)
  assert.equal(a.seed, 5)
  assert.notDeepEqual(meanCi(X, (x) => x, { seed: 6, resamples: 2000 }).low, a.low)
  const r = seededRandom(1)
  const draws = Array.from({ length: 1000 }, r)
  assert.ok(draws.every((d) => d >= 0 && d < 1))
})

test('clustering by base item: four identical variants per item give the CI of the base items, not a 2x narrower one', () => {
  const rand = seededRandom(3)
  const base = Array.from({ length: 60 }, (_, i) => ({ id: `q${i}`, v: rand() < 0.6 ? 1 : 0 }))
  const variants = base.flatMap((b) => ['', '--hi', '--rom', '--typo'].map((s) => ({ id: b.id + s, base: b.id, v: b.v })))
  const own = meanCi(base, (r) => r.v, { seed: 1, resamples: 4000 })
  const clustered = meanCi(variants, (r) => r.v, { cluster: (r) => r.base, seed: 1, resamples: 4000 })
  const naive = meanCi(variants, (r) => r.v, { seed: 1, resamples: 4000 })
  const w = (c: { low: number; high: number }) => c.high - c.low
  close(w(clustered), w(own), 0.02, 'clustered width')
  assert.ok(w(naive) < 0.65 * w(clustered), `naive ${w(naive)} vs clustered ${w(clustered)}`)
  assert.equal(clustered.clusters, 60)
})

test('pooled ratio bootstrap resamples answers (citation recall pooling, M-GEN-06)', () => {
  const answers = [{ ok: 3, all: 4 }, { ok: 1, all: 1 }, { ok: 0, all: 2 }, { ok: 5, all: 5 }, { ok: 2, all: 3 }, { ok: 4, all: 4 }]
  const ci = pooledRatioCi(answers, (a) => a.ok, (a) => a.all, { seed: 2, resamples: 3000 })
  close(ci.estimate, 15 / 19, 1e-12)
  assert.ok(ci.low < ci.estimate && ci.high > ci.estimate && ci.high <= 1)
})

test('degenerate samples: constant data gives a point interval; empty input is an error', () => {
  const ci = bcaBootstrap([1, 1, 1, 1], (xs) => xs.reduce((s, x) => s + x, 0) / xs.length, { resamples: 500 })
  assert.deepEqual([ci.low, ci.high], [1, 1])
  assert.throws(() => meanCi([], (x: number) => x))
})

test('sign-flip permutation clustered by base item', () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({ base: `q${i}`, d: 0.05 + (i % 3) * 0.01 }))
  const pos = signFlipTest(rows, (r) => r.d, { cluster: (r) => r.base, alternative: 'greater', resamples: 4000, seed: 9 })
  assert.ok(pos.p < 0.001, `all-positive differences: p ${pos.p}`)
  close(pos.meanDiff, rows.reduce((s, r) => s + r.d, 0) / 40, 1e-12)
  const rand = seededRandom(4)
  const noise = Array.from({ length: 200 }, (_, i) => ({ base: `q${i}`, d: rand() - 0.5 }))
  const nul = signFlipTest(noise, (r) => r.d, { cluster: (r) => r.base, resamples: 4000, seed: 9 })
  assert.ok(nul.p > 0.05, `pure noise: p ${nul.p}`)
})
