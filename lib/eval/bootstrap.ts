/**
 * Resampling statistics for the gates (plan file 05 section 7):
 * - bcaBootstrap: BCa bootstrap CI (Efron 1987; Efron and Tibshirani 1993,
 *   ch. 14), resampling CLUSTERS (base items: an item and its Hindi,
 *   romanised and typo variants move together), acceleration from the
 *   leave-one-cluster-out jackknife. 10,000 resamples by default; the seed is
 *   returned so the report can record it.
 * - signFlipTest: paired continuous test, sign-flip permutation of the
 *   per-cluster summed differences.
 * Deterministic: a seeded mulberry32 generator, no Math.random.
 */
import { normalCdf, normalQuantile } from './stats'

export const DEFAULT_RESAMPLES = 10_000
export const DEFAULT_SEED = 20261215

/** mulberry32: small, fast, seeded 32-bit generator in [0, 1). */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface BootstrapOptions<T> {
  /** Cluster key of a row (base item). Default: every row is its own cluster. */
  cluster?: (row: T) => string
  resamples?: number
  seed?: number
  /** Two-sided level, default 0.95. */
  level?: number
}

export interface BootstrapCi {
  estimate: number
  low: number
  high: number
  method: 'BCa'
  resamples: number
  seed: number
  clusters: number
  /** Bias correction and acceleration (reported for audit). */
  z0: number
  acceleration: number
  /** Resamples whose statistic was not finite (left out). */
  dropped: number
}

function groupClusters<T>(rows: T[], key?: (row: T) => string): T[][] {
  if (!key) return rows.map((r) => [r])
  const by = new Map<string, T[]>()
  for (const r of rows) {
    const k = key(r)
    const g = by.get(k)
    if (g) g.push(r)
    else by.set(k, [r])
  }
  return [...by.values()]
}

/** Linear-interpolated quantile of sorted values (numpy "linear"). */
function sortedQuantile(xs: number[], p: number): number {
  const h = (xs.length - 1) * Math.min(1, Math.max(0, p))
  const lo = Math.floor(h)
  const hi = Math.min(xs.length - 1, lo + 1)
  return xs[lo]! + (h - lo) * (xs[hi]! - xs[lo]!)
}

/**
 * BCa bootstrap CI of `stat(rows)`, resampling whole clusters with
 * replacement. Throws when the statistic of the full sample is not finite.
 */
export function bcaBootstrap<T>(rows: T[], stat: (rows: T[]) => number, opts: BootstrapOptions<T> = {}): BootstrapCi {
  const resamples = opts.resamples ?? DEFAULT_RESAMPLES
  const seed = opts.seed ?? DEFAULT_SEED
  const level = opts.level ?? 0.95
  if (!rows.length) throw new Error('bcaBootstrap: no rows')
  if (!(level > 0 && level < 1)) throw new Error(`bcaBootstrap: level must be in (0, 1), got ${level}`)
  const estimate = stat(rows)
  if (!Number.isFinite(estimate)) throw new Error('bcaBootstrap: statistic of the full sample is not finite')
  const clusters = groupClusters(rows, opts.cluster)
  const k = clusters.length
  const base = { estimate, method: 'BCa' as const, resamples, seed, clusters: k }
  if (k < 2) return { ...base, low: estimate, high: estimate, z0: 0, acceleration: 0, dropped: 0 }

  const rand = seededRandom(seed)
  const thetas: number[] = []
  let dropped = 0
  for (let b = 0; b < resamples; b++) {
    const sample: T[] = []
    for (let j = 0; j < k; j++) for (const r of clusters[Math.floor(rand() * k)]!) sample.push(r)
    const t = stat(sample)
    if (Number.isFinite(t)) thetas.push(t)
    else dropped++
  }
  if (!thetas.length) throw new Error('bcaBootstrap: every resample gave a non-finite statistic')
  thetas.sort((x, y) => x - y)
  if (thetas[0] === thetas[thetas.length - 1]) return { ...base, low: thetas[0]!, high: thetas[0]!, z0: 0, acceleration: 0, dropped }

  const below = thetas.filter((t) => t < estimate).length
  const equal = thetas.filter((t) => t === estimate).length
  const share = Math.min(1 - 0.5 / thetas.length, Math.max(0.5 / thetas.length, (below + 0.5 * equal) / thetas.length))
  const z0 = normalQuantile(share)

  // Leave-one-cluster-out jackknife for the acceleration.
  const jack: number[] = []
  for (let j = 0; j < k; j++) {
    const t = stat(clusters.flatMap((c, i) => (i === j ? [] : c)))
    if (Number.isFinite(t)) jack.push(t)
  }
  const mean = jack.reduce((s, t) => s + t, 0) / (jack.length || 1)
  let num = 0, den = 0
  for (const t of jack) { const d = mean - t; num += d ** 3; den += d * d }
  const acceleration = den > 0 ? num / (6 * den ** 1.5) : 0

  const zLo = normalQuantile((1 - level) / 2)
  const zHi = -zLo
  const adj = (z: number) => normalCdf(z0 + (z0 + z) / (1 - acceleration * (z0 + z)))
  return { ...base, low: sortedQuantile(thetas, adj(zLo)), high: sortedQuantile(thetas, adj(zHi)), z0, acceleration, dropped }
}

/** Mean of a numeric field with the BCa CI, clustered by `cluster`. */
export function meanCi<T>(rows: T[], value: (row: T) => number, opts: BootstrapOptions<T> = {}): BootstrapCi {
  return bcaBootstrap(rows, (rs) => rs.reduce((s, r) => s + value(r), 0) / rs.length, opts)
}

/** Pooled ratio sum(num) / sum(den) with the cluster bootstrap (citation recall / precision, M-GEN-06). */
export function pooledRatioCi<T>(rows: T[], num: (row: T) => number, den: (row: T) => number, opts: BootstrapOptions<T> = {}): BootstrapCi {
  return bcaBootstrap(rows, (rs) => {
    const d = rs.reduce((s, r) => s + den(r), 0)
    return d ? rs.reduce((s, r) => s + num(r), 0) / d : NaN
  }, opts)
}

export interface SignFlipResult { meanDiff: number; p: number; resamples: number; seed: number; clusters: number }

/**
 * Paired continuous test (05 section 7): the per-cluster sums of the paired
 * differences get random signs; p = (1 + #{T* as extreme as T}) / (B + 1).
 * `alternative` 'greater' tests mean difference > 0.
 */
export function signFlipTest<T>(rows: T[], diff: (row: T) => number, opts: BootstrapOptions<T> & { alternative?: 'two-sided' | 'greater' | 'less' } = {}): SignFlipResult {
  const resamples = opts.resamples ?? DEFAULT_RESAMPLES
  const seed = opts.seed ?? DEFAULT_SEED
  const alternative = opts.alternative ?? 'two-sided'
  if (!rows.length) throw new Error('signFlipTest: no rows')
  const sums = groupClusters(rows, opts.cluster).map((c) => c.reduce((s, r) => s + diff(r), 0))
  const observed = sums.reduce((s, x) => s + x, 0)
  const rand = seededRandom(seed)
  const eps = 1e-12 * (1 + Math.abs(observed))
  let extreme = 0
  for (let b = 0; b < resamples; b++) {
    let t = 0
    for (const s of sums) t += rand() < 0.5 ? -s : s
    if (alternative === 'greater' ? t >= observed - eps : alternative === 'less' ? t <= observed + eps : Math.abs(t) >= Math.abs(observed) - eps) extreme++
  }
  return { meanDiff: observed / rows.length, p: (1 + extreme) / (resamples + 1), resamples, seed, clusters: sums.length }
}

