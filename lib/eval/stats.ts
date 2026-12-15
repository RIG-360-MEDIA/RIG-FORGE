/**
 * Statistics for the quality gates (plan file 05 section 7; eval/METRICS.md
 * section 7). Pure functions, no dependencies, deterministic.
 *
 * - wilson: proportions and every "0 of n" bound.
 * - mcnemarExact / mcnemarOneSided: paired binary tests on the discordant
 *   counts (b = candidate worse, c = candidate better).
 * - newcombePaired: CI of a paired difference of proportions (Newcombe 1998,
 *   method 10, hybrid score); the one-sided non-inferiority bound uses it.
 * - holm: Holm-Bonferroni step-down for several primaries (Holm 1979).
 * - quantileCi: distribution-free order-statistic CI of a quantile (M-OPS-01).
 * - power helpers: the section 7.1 formulas, so a gate can pre-register n.
 *
 * Bootstrap (BCa, clustered) and the sign-flip permutation live in
 * lib/eval/bootstrap.ts.
 */

export interface Interval { p: number; low: number; high: number }

/** Two-sided 95% normal quantile (scipy norm.ppf(0.975)). */
export const Z95 = 1.959963984540054

// ── Normal distribution ─────────────────────────────────────────────────────

/** Standard normal CDF (Hart 1968 as given by West 2005; absolute error below 1e-14). */
export function normalCdf(x: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 1 : 0
  const ax = Math.abs(x)
  let c: number
  if (ax > 37) c = 0
  else {
    const e = Math.exp(-ax * ax / 2)
    if (ax < 7.07106781186547) {
      let n = 3.52624965998911e-2 * ax + 0.700383064443688
      n = n * ax + 6.37396220353165; n = n * ax + 33.912866078383; n = n * ax + 112.079291497871
      n = n * ax + 221.213596169931; n = n * ax + 220.206867912376
      let d = 8.83883476483184e-2 * ax + 1.75566716318264
      d = d * ax + 16.064177579207; d = d * ax + 86.7807322029461; d = d * ax + 296.564248779674
      d = d * ax + 637.333633378831; d = d * ax + 793.826512519948; d = d * ax + 440.413735824752
      c = e * n / d
    } else {
      let b = ax + 0.65
      b = ax + 4 / b; b = ax + 3 / b; b = ax + 2 / b; b = ax + 1 / b
      c = e / b / 2.506628274631
    }
  }
  return x > 0 ? 1 - c : c
}

/** Standard normal quantile (Acklam's rational approximation plus one Halley step). */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) {
    if (p === 0) return -Infinity
    if (p === 1) return Infinity
    throw new Error(`normalQuantile: p must be in [0, 1], got ${p}`)
  }
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239]
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1]
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416]
  const lo = 0.02425
  let x: number
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p))
    x = (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
  } else if (p <= 1 - lo) {
    const q = p - 0.5
    const r = q * q
    x = (((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p))
    x = -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
  }
  const e = normalCdf(x) - p
  const u = e * Math.sqrt(2 * Math.PI) * Math.exp(x * x / 2)
  return x - u / (1 + x * u / 2)
}

// ── Binomial distribution ──────────────────────────────────────────────────

const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7]

/** log Gamma(x) for x > 0 (Lanczos, g = 7). */
export function logGamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x)
  const z = x - 1
  let s = LANCZOS[0]!
  for (let i = 1; i < 9; i++) s += LANCZOS[i]! / (z + i)
  const t = z + 7.5
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(s)
}

function checkBinom(n: number, p: number): void {
  if (!Number.isInteger(n) || n < 0) throw new Error(`binomial: n must be a non-negative integer, got ${n}`)
  if (!(p >= 0 && p <= 1)) throw new Error(`binomial: p must be in [0, 1], got ${p}`)
}

export function binomPmf(k: number, n: number, p: number): number {
  checkBinom(n, p)
  if (!Number.isInteger(k) || k < 0 || k > n) return 0
  if (p === 0) return k === 0 ? 1 : 0
  if (p === 1) return k === n ? 1 : 0
  return Math.exp(logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1) + k * Math.log(p) + (n - k) * Math.log(1 - p))
}

/** P(X <= k), X ~ Binomial(n, p). */
export function binomCdf(k: number, n: number, p: number): number {
  if (k < 0) return 0
  if (k >= n) return 1
  let s = 0
  for (let i = 0; i <= Math.floor(k); i++) s += binomPmf(i, n, p)
  return Math.min(1, s)
}

/** P(X >= k), X ~ Binomial(n, p), summed from the upper tail (no 1 - cdf cancellation). */
export function binomUpperTail(k: number, n: number, p: number): number {
  if (k <= 0) return 1
  if (k > n) return 0
  let s = 0
  for (let i = Math.ceil(k); i <= n; i++) s += binomPmf(i, n, p)
  return Math.min(1, s)
}

/** Smallest k with P(X <= k) >= q (scipy binom.ppf). */
export function binomQuantile(q: number, n: number, p: number): number {
  checkBinom(n, p)
  let s = 0
  for (let k = 0; k <= n; k++) {
    s += binomPmf(k, n, p)
    if (s >= q - 1e-12) return k
  }
  return n
}

// ── Proportions ─────────────────────────────────────────────────────────────

/** Wilson score interval (two-sided; 95% by default). */
export function wilson(k: number, n: number, z = Z95): Interval {
  if (!Number.isInteger(n) || n <= 0) throw new Error(`wilson: n must be a positive integer, got ${n}`)
  if (!Number.isInteger(k) || k < 0 || k > n) throw new Error(`wilson: k must be an integer in [0, n], got ${k} of ${n}`)
  const p = k / n
  const d = 1 + (z * z) / n
  const centre = (p + (z * z) / (2 * n)) / d
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d
  return { p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) }
}

// ── Paired binary ───────────────────────────────────────────────────────────

function checkCounts(...xs: number[]): void {
  for (const x of xs) if (!Number.isInteger(x) || x < 0) throw new Error(`paired counts must be non-negative integers, got ${xs.join(', ')}`)
}

/** Exact two-sided McNemar p: 2 * P(X <= min(b, c)), X ~ Binomial(b + c, 1/2), capped at 1. */
export function mcnemarExact(b: number, c: number): number {
  checkCounts(b, c)
  if (b + c === 0) return 1
  return Math.min(1, 2 * binomCdf(Math.min(b, c), b + c, 0.5))
}

/** Exact one-sided McNemar p for "b exceeds c": P(X >= b), X ~ Binomial(b + c, 1/2). */
export function mcnemarOneSided(b: number, c: number): number {
  checkCounts(b, c)
  if (b + c === 0) return 1
  return binomUpperTail(b, b + c, 0.5)
}

export interface PairedTable {
  /** Event in both arms. */
  a: number
  /** Event in arm 1 only. */
  b: number
  /** Event in arm 2 only. */
  c: number
  /** Event in neither arm. */
  d: number
}

/**
 * Newcombe (1998) method 10 CI for p1 - p2 = (b - c) / n of a paired 2x2
 * table, from the Wilson intervals of the two marginals and the phi
 * correlation. `z` sets the level (1.645 gives the one-sided 95% bound used
 * by the non-inferiority test).
 */
export function newcombePaired(t: PairedTable, z = Z95): Interval {
  checkCounts(t.a, t.b, t.c, t.d)
  const n = t.a + t.b + t.c + t.d
  if (!n) throw new Error('newcombePaired: empty table')
  const p1 = (t.a + t.b) / n
  const p2 = (t.a + t.c) / n
  const w1 = wilson(t.a + t.b, n, z)
  const w2 = wilson(t.a + t.c, n, z)
  const denom = Math.sqrt((t.a + t.b) * (t.c + t.d) * (t.a + t.c) * (t.b + t.d))
  const phi = denom ? (t.a * t.d - t.b * t.c) / denom : 0
  const diff = p1 - p2
  const dl1 = p1 - w1.low, du1 = w1.high - p1, dl2 = p2 - w2.low, du2 = w2.high - p2
  const low = diff - Math.sqrt(Math.max(0, dl1 * dl1 - 2 * phi * dl1 * du2 + du2 * du2))
  const high = diff + Math.sqrt(Math.max(0, du1 * du1 - 2 * phi * du1 * dl2 + dl2 * dl2))
  return { p: diff, low: Math.max(-1, low), high: Math.min(1, high) }
}

/** Tango's score statistic for H0: p1 - p2 = delta (Tango 1998; Fagerland, Lydersen and Laake 2013, eq. for the constrained MLE). */
function tangoScore(b: number, c: number, n: number, delta: number): number {
  const A = 2 * n
  const B = -b - c + (2 * n - b + c) * delta
  const C = -c * delta * (1 - delta)
  const p21 = (Math.sqrt(Math.max(0, B * B - 4 * A * C)) - B) / (2 * A)
  const v = n * (2 * p21 + delta * (1 - delta))
  const num = b - c - n * delta
  return v > 0 ? num / Math.sqrt(v) : num === 0 ? 0 : Math.sign(num) * Infinity
}

/**
 * Tango (1998) asymptotic score CI for p1 - p2 = (b - c) / n of a paired
 * table (b = event in arm 1 only, c = event in arm 2 only). At delta = 0 the
 * statistic is the McNemar z, so 0 is outside the interval exactly when the
 * asymptotic McNemar test rejects.
 */
export function tangoPaired(t: PairedTable, z = Z95): Interval {
  checkCounts(t.a, t.b, t.c, t.d)
  const n = t.a + t.b + t.c + t.d
  if (!n) throw new Error('tangoPaired: empty table')
  const diff = (t.b - t.c) / n
  const root = (lo: number, hi: number, target: number) => {
    // tangoScore is decreasing in delta.
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2
      if (tangoScore(t.b, t.c, n, mid) > target) lo = mid
      else hi = mid
    }
    return (lo + hi) / 2
  }
  const low = tangoScore(t.b, t.c, n, -1) <= z ? -1 : root(-1, diff, z)
  const high = tangoScore(t.b, t.c, n, 1) >= -z ? 1 : root(diff, 1, -z)
  return { p: diff, low, high }
}

export interface NonInferiority {
  /** Paired difference (worse direction positive): (b - c) / n. */
  diff: number
  /** One-sided (1 - alpha) upper bound of diff. */
  upper: number
  margin: number
  method: 'tango' | 'newcombe'
  pass: boolean
}

/**
 * Paired non-inferiority for a rate where higher is worse (wrong rate):
 * PASS when the one-sided (1 - alpha) upper bound of rate(candidate) -
 * rate(baseline) is below the margin (05 section 7). The table's arm 1 is the
 * candidate: b = event in the candidate only, c = event in the baseline only.
 * The bound is Tango's score bound by default ("Newcombe (Tango)" in 05
 * section 7); Newcombe's method 10 is available for comparison.
 */
export function pairedNonInferiority(t: PairedTable, margin: number, alpha = 0.05, method: 'tango' | 'newcombe' = 'tango'): NonInferiority {
  if (!(margin > 0 && margin < 1)) throw new Error(`pairedNonInferiority: margin must be a fraction in (0, 1), got ${margin}`)
  const z = normalQuantile(1 - alpha)
  const ci = method === 'tango' ? tangoPaired(t, z) : newcombePaired(t, z)
  return { diff: ci.p, upper: ci.high, margin, method, pass: ci.high < margin }
}

// ── Multiplicity ────────────────────────────────────────────────────────────

/** Holm-Bonferroni step-down: adjusted p-values and rejections, in input order. */
export function holm(ps: number[], alpha = 0.05): { adjusted: number[]; reject: boolean[] } {
  for (const p of ps) if (!(p >= 0 && p <= 1)) throw new Error(`holm: p-values must be in [0, 1], got ${p}`)
  const m = ps.length
  const order = ps.map((p, i) => ({ p, i })).sort((x, y) => x.p - y.p || x.i - y.i)
  const adjusted = new Array<number>(m).fill(1)
  const reject = new Array<boolean>(m).fill(false)
  let running = 0
  let stopped = false
  order.forEach(({ p, i }, rank) => {
    running = Math.max(running, Math.min(1, (m - rank) * p))
    adjusted[i] = running
    if (!stopped && p <= alpha / (m - rank)) reject[i] = true
    else stopped = true
  })
  return { adjusted, reject }
}

// ── Quantiles ───────────────────────────────────────────────────────────────

export interface QuantileRanks {
  /** 1-based order-statistic ranks of the bounds; null when the sample is too small for that bound. */
  lower: number | null
  upper: number | null
  coverage: number
}

/**
 * Distribution-free CI ranks of the q quantile (M-OPS-01): lower =
 * binom.ppf(alpha/2; n, q), upper = binom.ppf(1 - alpha/2; n, q) + 1, coverage
 * P(lower <= Y < upper), Y ~ Binomial(n, q). n = 300, q = 0.95: 277th to
 * 293rd (96.7%).
 */
export function quantileCiRanks(n: number, q = 0.95, level = 0.95): QuantileRanks {
  if (!Number.isInteger(n) || n <= 0) throw new Error(`quantileCiRanks: n must be a positive integer, got ${n}`)
  const a = 1 - level
  const l = binomQuantile(a / 2, n, q)
  const u = binomQuantile(1 - a / 2, n, q) + 1
  const lower = l >= 1 ? l : null
  const upper = u <= n ? u : null
  const coverage = binomCdf(u - 1, n, q) - binomCdf(l - 1, n, q)
  return { lower, upper, coverage }
}

export interface QuantileCi { n: number; q: number; value: number; low: number | null; high: number | null; ranks: QuantileRanks }

/** Point (nearest rank, ceil(q n)) and order-statistic CI of the q quantile of `values`. */
export function quantileCi(values: number[], q = 0.95, level = 0.95): QuantileCi {
  const xs = values.filter((v) => Number.isFinite(v)).sort((x, y) => x - y)
  if (xs.length !== values.length) throw new Error(`quantileCi: ${values.length - xs.length} non-finite values`)
  if (!xs.length) throw new Error('quantileCi: no values')
  const n = xs.length
  const ranks = quantileCiRanks(n, q, level)
  return {
    n, q, value: xs[Math.max(0, Math.ceil(q * n) - 1)]!, ranks,
    low: ranks.lower === null ? null : xs[ranks.lower - 1]!, high: ranks.upper === null ? null : xs[ranks.upper - 1]!,
  }
}

// ── Power (05 section 7.1) ──────────────────────────────────────────────────

/** McNemar n (two-sided alpha, normal approximation): (z_a/2 sqrt(p_d) + z_b sqrt(p_d - d^2))^2 / d^2, ceiling. */
export function mcnemarSampleSize(pd: number, d: number, alpha = 0.05, power = 0.8): number {
  return Math.ceil(mcnemarN(pd, d, alpha, power))
}

function mcnemarN(pd: number, d: number, alpha: number, power: number): number {
  if (!(pd > 0 && pd <= 1) || !(d > 0 && d * d < pd)) throw new Error(`mcnemar n: need 0 < d^2 < p_d <= 1 (p_d ${pd}, d ${d})`)
  const za = normalQuantile(1 - alpha / 2)
  const zb = normalQuantile(power)
  return (za * Math.sqrt(pd) + zb * Math.sqrt(pd - d * d)) ** 2 / (d * d)
}

/** Smallest paired change d detectable with n items by the McNemar n formula (bisection). */
export function mcnemarDetectable(n: number, pd: number, alpha = 0.05, power = 0.8): number {
  let lo = 1e-4, hi = Math.sqrt(pd) - 1e-9
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2
    if (mcnemarN(pd, mid, alpha, power) > n) lo = mid
    else hi = mid
  }
  return hi
}

/**
 * Power of the exact two-sided McNemar test at level alpha: discordant D ~
 * Binomial(n, p_d), b | D ~ Binomial(D, (p_d + d) / (2 p_d)).
 */
export function mcnemarExactPower(n: number, pd: number, d: number, alpha = 0.05): number {
  const q = (pd + d) / (2 * pd)
  let total = 0
  for (let D = 1; D <= n; D++) {
    const w = binomPmf(D, n, pd)
    if (w < 1e-13) continue
    // Two-sided exact rejection region {b <= k} U {b >= D - k}.
    let k = -1
    while (k + 1 <= D && Math.min(1, 2 * binomCdf(k + 1, D, 0.5)) <= alpha) k++
    if (k < 0) continue
    const lower = binomCdf(k, D, q)
    const upper = D - k > k ? binomUpperTail(D - k, D, q) : 0
    total += w * (lower + upper)
  }
  return total
}

/** Smallest d with exact McNemar power >= `power` (bisection on [lo, hi]). */
export function mcnemarExactDetectable(n: number, pd: number, alpha = 0.05, power = 0.8, lo = 0.005, hi = 0.3): number {
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (mcnemarExactPower(n, pd, mid, alpha) < power) lo = mid
    else hi = mid
  }
  return hi
}

/**
 * Rejection rate of the one-sided exact McNemar test for a drop (p < alpha)
 * with n pairs, discordance p_d and true drop d (d = 0: false-signal rate;
 * TH-29).
 */
export function mcnemarOneSidedRejectRate(n: number, pd: number, d: number, alpha: number): number {
  const q = (pd + d) / (2 * pd)
  let total = 0
  for (let D = 1; D <= n; D++) {
    const w = binomPmf(D, n, pd)
    let b = 0
    while (b <= D && binomUpperTail(b, D, 0.5) >= alpha) b++
    if (b <= D) total += w * binomUpperTail(b, D, q)
  }
  return total
}

/** Paired non-inferiority n (one-sided alpha): (z_a + z_b)^2 p_d / m^2, ceiling. */
export function nonInferioritySampleSize(pd: number, margin: number, alpha = 0.05, power = 0.8): number {
  return Math.ceil(((normalQuantile(1 - alpha) + normalQuantile(power)) ** 2 * pd) / (margin * margin))
}

/** Paired non-inferiority power (normal approximation): Phi(m sqrt(n / p_d) - z_a). */
export function nonInferiorityPower(n: number, pd: number, margin: number, alpha = 0.05): number {
  return normalCdf(margin * Math.sqrt(n / pd) - normalQuantile(1 - alpha))
}

/** One-sided two-proportion z-test power for a drop from p1 (n1 items) to p2 (n2 items), unpooled SE (TH-20). */
export function twoProportionPower(n1: number, p1: number, n2: number, p2: number, alpha = 0.05): number {
  const se = Math.sqrt((p1 * (1 - p1)) / n1 + (p2 * (1 - p2)) / n2)
  return normalCdf((p1 - p2) / se - normalQuantile(1 - alpha))
}

/**
 * TH-20: one-sided z-test (unpooled SE) that p1 - p2 exceeds `delta` (tranche
 * p1 = k1/n1, FRESH p2 = k2/n2; BLOCK when p < 0.05 for delta = 0.10).
 */
export function twoProportionShiftTest(k1: number, n1: number, k2: number, n2: number, delta: number): { diff: number; z: number; p: number } {
  if (!(n1 > 0 && n2 > 0) || k1 < 0 || k2 < 0 || k1 > n1 || k2 > n2) throw new Error('twoProportionShiftTest: counts out of range')
  const p1 = k1 / n1, p2 = k2 / n2
  const se = Math.sqrt((p1 * (1 - p1)) / n1 + (p2 * (1 - p2)) / n2)
  const z = se > 0 ? (p1 - p2 - delta) / se : p1 - p2 > delta ? Infinity : -Infinity
  return { diff: p1 - p2, z, p: 1 - normalCdf(z) }
}
