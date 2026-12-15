/**
 * Clarify v2 inside the chat's query planning (lib/rag/understand.ts), only
 * with RAG_CLARIFY_V2 on. Turns one user message into: ask one question, or
 * search (with every case when the user asked for all cases, said "don't
 * know", or the loop bound was reached).
 */
import type { QueryConstraints } from '@/lib/rag/query-match'
import type { Requirement, RequirementCheck } from '@/lib/rag/requirements'

import { clarifyStep, slotsFor } from './index'
import type { ClarifyState, SlotName } from './slots'

const SLOT_REQ: Partial<Record<SlotName, Requirement>> = { state: 'state', plot_area: 'area', use: 'use' }

export type ClarifyV2Plan =
  | { kind: 'ask'; text: string; clarify: ClarifyState; pending: Requirement[]; state?: string }
  | { kind: 'search'; query: string; allCases: boolean; clarify: ClarifyState; pending: Requirement[]; state?: string }

export function clarifyV2Plan(i: {
  content: string
  /** The search text so far (merged with the previous turn for a follow-up). */
  merged: string
  previous: { clarify?: unknown } | null
  scope: string
  turnId?: string
  check: RequirementCheck
  full: QueryConstraints
  state: string | undefined
}): ClarifyV2Plan {
  const step = clarifyStep({
    content: i.content,
    stored: i.previous?.clarify,
    scope: i.scope,
    turnId: i.turnId,
    missing: i.check.numeric ? slotsFor(i.check.missing) : [],
    family: i.check.numeric ? undefined : [],
  })
  const slots = step.state.slots
  const known = typeof slots.state?.value === 'string' ? slots.state.value : undefined
  const state = i.state ?? known
  if (step.decision.kind === 'ask') {
    const req = SLOT_REQ[step.decision.slot]
    return { kind: 'ask', text: [step.echo, step.decision.text].filter(Boolean).join(' '), clarify: step.state, pending: req ? [req] : [], state }
  }
  // Details given in earlier turns that the merged text lost go back into the search.
  const extra: string[] = []
  if (!i.full.uses.length && typeof slots.use?.value === 'string') extra.push(slots.use.value.replace(/_/g, ' '))
  if (i.full.area === null && typeof slots.plot_area?.value === 'number') extra.push(`${slots.plot_area.value} sq m`)
  return {
    kind: 'search',
    query: [i.merged, ...extra].join(' ').slice(0, 1000),
    allCases: step.decision.kind === 'all_cases',
    clarify: step.state,
    pending: [],
    state,
  }
}
