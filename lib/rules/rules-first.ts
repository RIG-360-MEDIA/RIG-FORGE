/**
 * Rules first (gap D1, RC8): before the document search, a numeric bylaw
 * question that is one plain lookup is answered from the rules database when
 * a verified row fits. Returns null whenever it cannot answer with certainty,
 * and the normal path runs. Off unless RULES_FIRST=true.
 */
import type { QueryConstraints } from '@/lib/rag/query-match'

import { answerFromRows, type RuleAnswerResult } from './answer-rule'
import type { RuleParameter, RuleRow } from './find-rule'
import { ruleLookupPlan } from './question'
import { loadRules } from './repository'

export function rulesFirstEnabled(): boolean {
  return process.env.RULES_FIRST === 'true'
}

export async function rulesFirstAnswer(opts: {
  organizationId: string
  state: string | null
  question: string
  constraints: QueryConstraints
}): Promise<Extract<RuleAnswerResult, { kind: 'answer' }> | { kind: 'none'; reason: string }> {
  if (!opts.state) return { kind: 'none', reason: 'no state' }
  const plan = ruleLookupPlan(opts.question, opts.constraints)
  if (!plan) return { kind: 'none', reason: 'not a single lookup' }
  const byParameter = new Map<RuleParameter, RuleRow[]>()
  try {
    // "Maximum FAR" may fall back to the plain FAR column (answer-rule rowsFor).
    const wanted = new Set<RuleParameter>([...plan.parameters, ...(plan.parameters.includes('far_max') ? ['far' as const] : [])])
    for (const p of wanted) byParameter.set(p, await loadRules(opts.organizationId, opts.state, p))
  } catch (err) {
    // The rules tables missing or unreachable must never block an answer.
    return { kind: 'none', reason: `rules unavailable: ${err instanceof Error ? err.message.slice(0, 120) : 'error'}` }
  }
  return answerFromRows(byParameter, plan)
}
