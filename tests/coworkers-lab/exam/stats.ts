// The sums behind the exam. Jobs are drawn as a whole: five runs of one job are not five independent facts.
import { range } from '../book/mark'
import { rng } from '../book/book'

export type Range = [number, number]
const mean = (xs: readonly number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length)

/** 95% range of an average over jobs, by drawing whole jobs again and again. The same numbers always give the same range. */
export function drawn(xs: readonly number[], times = 4000, seed = 1): Range {
  if (xs.length === 0) return [0, 1]
  const r = rng(seed)
  const all = Array.from({ length: times }, () => mean(xs.map(() => xs[Math.floor(r() * xs.length)]!))).sort((a, b) => a - b)
  return [all[Math.floor(times * 0.025)]!, all[Math.ceil(times * 0.975) - 1]!]
}

/** Share of runs that passed. With all or none right, drawing gives a range of nothing, which would be a lie: then the plain range over jobs counts. */
export function shareOfRuns(byJob: readonly number[]): { share: number; range: Range } {
  const share = mean(byJob)
  const [a, b] = drawn(byJob)
  const [c, d] = range(share * byJob.length, byJob.length)
  return { share, range: share === 0 || share === 1 ? [c, d] : [a, b] }
}
export const shareOfJobs = (whole: number, of: number): { share: number; range: Range } => ({ share: of === 0 ? 0 : whole / of, range: range(whole, of) })

/** How likely this many jobs lean one way by chance alone, when neither side is better. Ties say nothing. */
export function signTest(up: number, down: number): number {
  const n = up + down
  if (n === 0) return 1
  const choose = (k: number): number => { let c = 1; for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1); return c }
  let p = 0
  for (let k = 0; k <= Math.min(up, down); k++) p += choose(k)
  return Math.min(1, (2 * p) / 2 ** n)
}

export interface Paired { jobs: number; difference: number; range: Range; up: number; down: number; chance: number; says: 'better' | 'worse' | 'no difference shown' }
/** The same jobs on both sides, compared job by job. "Better" needs both a range without zero and enough jobs that lean that way. */
export function paired(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): Paired {
  const both = [...a.keys()].filter((k) => b.has(k)).sort()
  const diffs = both.map((k) => a.get(k)! - b.get(k)!)
  const [lo, hi] = both.length === 0 ? [-1, 1] : drawn(diffs)
  const [up, down] = [diffs.filter((d) => d > 0).length, diffs.filter((d) => d < 0).length]
  const chance = signTest(up, down)
  const sure = chance < 0.05
  return { jobs: both.length, difference: mean(diffs), range: [lo, hi], up, down, chance, says: sure && lo > 0 ? 'better' : sure && hi < 0 ? 'worse' : 'no difference shown' }
}
export const percent = (x: number): string => `${Math.round(x * 100)}%`
export const inWords = (r: Range): string => `${percent(r[0])} to ${percent(r[1])}`
