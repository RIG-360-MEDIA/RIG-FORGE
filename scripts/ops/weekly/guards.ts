/**
 * Weekly answer runs: budget / quota guard and the paired H-MON comparison
 * (plan ST7.01.04 SUB d and SUB e; TH-29, Q-13, D-22, AL-22).
 *
 * Budget: skip with SKIPPED-QUOTA when a provider's headroom is below 1.5x the
 * expected calls, SKIPPED-BUDGET when the month would exceed the D-22 cap; warn
 * (AL-22) above 80% of the cap. A skipped week is "not measured", never estimated.
 *
 * H-MON is block-only: a first signal is a production drop with one-sided
 * exact McNemar p < 0.01 on the discordant pairs (b = correct off-production
 * only, c = correct in production only); it needs a confirming paired run
 * before BLOCK. A clean H-MON never passes a quality threshold.
 */

export interface ProviderPlan {
  provider: string
  expectedCalls: number
  headroomCalls: number
  expectedCost: number
}

export type BudgetDecision =
  | { run: true; warn: boolean; monthAfter: number }
  | { run: false; status: 'SKIPPED-QUOTA' | 'SKIPPED-BUDGET'; reason: string }

export function budgetGuard(plans: ProviderPlan[], monthToDate: number, cap: number, warnShare = 0.8): BudgetDecision {
  for (const p of plans) {
    if (p.headroomCalls < 1.5 * p.expectedCalls) {
      return { run: false, status: 'SKIPPED-QUOTA', reason: `${p.provider}: headroom ${p.headroomCalls} < 1.5 x expected ${p.expectedCalls}` }
    }
  }
  const monthAfter = monthToDate + plans.reduce((s, p) => s + p.expectedCost, 0)
  if (monthAfter > cap) return { run: false, status: 'SKIPPED-BUDGET', reason: `month would reach ${monthAfter.toFixed(2)} > cap ${cap}` }
  return { run: true, warn: monthAfter > warnShare * cap, monthAfter }
}

/** One-sided exact McNemar: P(X >= b) for X ~ Binomial(b + c, 1/2). */
export function mcnemarOneSided(b: number, c: number): number {
  const n = b + c
  if (n === 0) return 1
  let logC = 0
  let p = 0
  for (let k = 0; k <= n; k++) {
    if (k > 0) logC += Math.log(n - k + 1) - Math.log(k)
    if (k >= b) p += Math.exp(logC - n * Math.LN2)
  }
  return Math.min(1, p)
}

export interface PairedItem {
  id: string
  production: boolean
  offProduction: boolean
}

export type HmonVerdict = 'CLEAN' | 'SIGNAL' | 'BLOCK' | 'NOT CONFIRMED'

export function hmonCompare(items: PairedItem[], alpha = 0.01) {
  const both = items.filter((i) => i.production && i.offProduction).length
  const b = items.filter((i) => !i.production && i.offProduction).length
  const c = items.filter((i) => i.production && !i.offProduction).length
  const neither = items.length - both - b - c
  const p = mcnemarOneSided(b, c)
  return { both, productionOnly: c, offProductionOnly: b, neither, p, signal: b > c && p < alpha }
}

/** First signal plus a confirming paired run: BLOCK only if both show the drop. */
export function hmonVerdict(first: { signal: boolean }, confirming: { signal: boolean } | null): HmonVerdict {
  if (!first.signal) return 'CLEAN'
  if (!confirming) return 'SIGNAL'
  return confirming.signal ? 'BLOCK' : 'NOT CONFIRMED'
}
