/**
 * A time budget for the bylaws cross-check (measured 17 Dec 2026: draft 9 s,
 * cross-check 134 s, because the check walks the provider chain one failing
 * provider at a time and the request has no overall limit).
 *
 * RAG_CROSSCHECK_BUDGET_MS (default 30000; 0 turns the limit off): when the
 * cross-check has not answered within the budget, the answer is the DRAFT, which
 * still goes through finalBylawsAnswer (every figure checked in code against the
 * passage it cites). The check keeps running in the background and its result
 * is ignored.
 */
export const CROSSCHECK_BUDGET_FLAG = 'RAG_CROSSCHECK_BUDGET_MS'
const DEFAULT_BUDGET_MS = 30_000

export function crossCheckBudgetMs(): number {
  const n = Number(process.env.RAG_CROSSCHECK_BUDGET_MS ?? 30_000)
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_BUDGET_MS
}

export const BUDGET_EXCEEDED = Symbol('crosscheck-budget-exceeded')

/**
 * The promise's value, or BUDGET_EXCEEDED once `ms` have passed (never when ms is 0).
 * A late result or failure of `p` is swallowed so it cannot become an unhandled rejection.
 */
export async function withBudget<T>(p: Promise<T>, ms: number): Promise<T | typeof BUDGET_EXCEEDED> {
  if (!(ms > 0)) return p
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = p.catch(() => undefined)
  const timeout = new Promise<typeof BUDGET_EXCEEDED>((resolve) => { timer = setTimeout(() => resolve(BUDGET_EXCEEDED), ms) })
  try {
    return await Promise.race([p, timeout])
  } finally {
    if (timer) clearTimeout(timer)
    void late
  }
}
