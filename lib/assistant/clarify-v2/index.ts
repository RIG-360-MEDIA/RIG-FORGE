/**
 * Clarify v2, one step per user turn (plan S5.05). Used by
 * lib/rag/understand.ts when RAG_CLARIFY_V2 is on.
 */
import type { Requirement } from '@/lib/rag/requirements'

import { askText, decide, type CaseOption, type ClarifyDecision } from './policy'
import { applyTurn, emptyState, readState, recordAsk, type ClarifyState, type SlotName } from './slots'

export * from './policy'
export * from './slots'

const REQ_SLOT: Record<Requirement, SlotName> = { state: 'state', area: 'plot_area', use: 'use' }
export const slotsFor = (missing: Requirement[]): SlotName[] => missing.map((m) => REQ_SLOT[m])

/** The slots a numeric bylaw answer depends on (requirements.ts). */
export const NUMERIC_FAMILY: readonly SlotName[] = ['state', 'plot_area', 'use']

export interface ClarifyStepInput {
  content: string
  /** The stored state from the previous document turn (unchecked). */
  stored: unknown
  scope: string
  turnId?: string
  dropdownState?: string
  /** Slots the question and the conversation do not give (checkRequirements). */
  missing: SlotName[]
  /** Every slot this question family depends on; defaults to NUMERIC_FAMILY. */
  family?: readonly SlotName[]
  cases?: CaseOption[]
}

export interface ClarifyStep {
  decision: ClarifyDecision
  /** The state to store with this turn. */
  state: ClarifyState
  /** "Using road width 12 m instead of 9 m." or ''. */
  echo: string
  duplicate: boolean
}

export function clarifyStep(i: ClarifyStepInput): ClarifyStep {
  const hindi = /\p{Script=Devanagari}/u.test(i.content)
  const base = readState(i.stored, i.scope) ?? emptyState(i.scope)
  const applied = applyTurn(base, i.content, { turnId: i.turnId, dropdownState: i.dropdownState }, hindi)
  const last = applied.state.asked[applied.state.asked.length - 1]
  if (applied.duplicate && last && last.turn === applied.state.turn) {
    // The same turn submitted twice: the same question again, not a second one.
    return { decision: { kind: 'ask', slot: last.slot, options: [], text: askText(last.slot, [], hindi) }, state: applied.state, echo: '', duplicate: true }
  }
  // Required = the family minus what was waived: what is missing now plus what is already filled.
  const required = (i.family ?? NUMERIC_FAMILY).filter((s) => i.missing.includes(s) || applied.state.slots[s] !== undefined)
  const decision = decide({ state: applied.state, text: i.content, required, cases: i.cases, hindi })
  const state = decision.kind === 'ask' ? recordAsk(applied.state, decision.slot) : applied.state
  return { decision, state, echo: applied.echo, duplicate: applied.duplicate }
}
