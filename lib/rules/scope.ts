/**
 * Decision D-6 (docs/DECISIONS.md): the states the rules database covers
 * first. Uttarakhand (MDDA and the state bye-laws) and Uttar Pradesh are where
 * Trijya works most; other states follow when a live project needs them.
 *
 * Rules for other states may still be entered and are answered from, but the
 * rule builder and the review queue work these states first, and the answer
 * path only promises a rules-backed figure for them. Override with
 * RULES_FIRST_STATES="Uttarakhand,Uttar Pradesh,Delhi" (state names as in
 * lib/rag/place.ts).
 */
export const DEFAULT_RULES_FIRST_STATES: readonly string[] = ['Uttarakhand', 'Uttar Pradesh']

export function rulesFirstStates(env: Record<string, string | undefined> = process.env): string[] {
  const raw = env.RULES_FIRST_STATES?.split(',').map((s) => s.trim()).filter(Boolean)
  return raw && raw.length ? raw : [...DEFAULT_RULES_FIRST_STATES]
}

/** Is this state in the first rules scope? Case-insensitive; null = no. */
export function inRulesFirstScope(state: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean {
  if (!state) return false
  const s = state.trim().toLowerCase()
  return rulesFirstStates(env).some((x) => x.toLowerCase() === s)
}

/** Sort states (or items with a state) so the first-scope states come first, in scope order. */
export function byRulesScope<T>(items: readonly T[], stateOf: (t: T) => string | null, env: Record<string, string | undefined> = process.env): T[] {
  const order = rulesFirstStates(env).map((s) => s.toLowerCase())
  const rank = (t: T) => {
    const i = order.indexOf((stateOf(t) ?? '').toLowerCase())
    return i === -1 ? order.length : i
  }
  return [...items].sort((a, b) => rank(a) - rank(b))
}
