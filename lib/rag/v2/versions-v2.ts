/**
 * Editions in retrieval v2 (plan ST1.03.05; RC-D2 until P2's resolver).
 *
 * Current and older editions are in the one fused pool. Older editions
 * (superseded, or not the family's latest) get a soft penalty
 * (RAG_OLDER_EDITION_PENALTY) unless the question asks for history. For a
 * history question the final list RESERVES two slots after the reranker:
 * the best current and the best older unit of the leading family, instead
 * of v1's four older passages before current rank 5 (which pushed the gold
 * row from 6 to 10 in up-cmp-ecs-open-vs-basement). "A vs B" between two
 * places is a comparison of places, not of editions.
 */
import { editionPolicyEnabled, isSupersededEdition, type Env } from '../edition/policy'
import { placesIn } from '../place'
import { asksForHistory } from '../versions'
import type { RetrievedUnit, UnitPayload } from './types'

const PLACE_COMPARISON = /\b(?:versus|vs\.?|compare[ds]?|comparison|differen(?:ce|t)\s+(?:between|from))\b/gi

/** asksForHistory, except "versus" / "compare" between two places (place detector first). */
export function asksForHistoryV2(question: string): boolean {
  if (!asksForHistory(question)) return false
  const places = placesIn(question)
  const twoPlaces = places.states.length >= 2 || new Set(places.matches.map((m) => m.city ?? m.state)).size >= 2
  if (!twoPlaces) return true
  return asksForHistory(question.replace(PLACE_COMPARISON, ' '))
}

/**
 * Off (main): superseded, or not latest in its family. With RAG_EDITION_POLICY
 * on: superseded only, because the registry projection never makes an
 * amendment in force "latest" (lib/rag/edition/policy.ts; T4 diagnosis D).
 */
export function isOlderEdition(p: UnitPayload, env: Env = process.env): boolean {
  if (editionPolicyEnabled(env)) return isSupersededEdition(p)
  return p.superseded === true || (p.latestInFamily === false && !!p.familyId)
}

/**
 * Multiplier for a unit's score: the penalty for an older edition, 1 otherwise or for history.
 * With RAG_EDITION_POLICY a superseded edition is hidden (0; owner decision 16 Dec 2026) and
 * hideSupersededUnits takes it out of the final list.
 */
export function editionMultiplier(p: UnitPayload, history: boolean, penalty: number, env: Env = process.env): number {
  if (history || !isOlderEdition(p, env)) return 1
  return editionPolicyEnabled(env) ? 0 : penalty
}

/**
 * RAG_EDITION_POLICY: units of a superseded edition leave the list unless the
 * question asks for history (asksForHistoryV2). Off: the list as given.
 * Nothing is deleted; the edition stays in the index.
 */
export function hideSupersededUnits<T extends { payload: UnitPayload }>(units: T[], question: string, env: Env = process.env): T[] {
  if (!editionPolicyEnabled(env) || asksForHistoryV2(question)) return units
  return units.filter((u) => !isSupersededEdition(u.payload))
}

/**
 * For a history question: make sure the final `k` holds the best current and
 * the best older unit of the leading family (the family of the first unit
 * that has one). Reserved units replace the lowest-ranked ones; order is
 * otherwise kept.
 */
export function reserveEditionSlots(ranked: RetrievedUnit[], k: number, env: Env = process.env): RetrievedUnit[] {
  const top = ranked.slice(0, k)
  const family = ranked.find((u) => u.payload.familyId)?.payload.familyId
  if (!family) return top
  const inFamily = ranked.filter((u) => u.payload.familyId === family)
  const current = inFamily.find((u) => !isOlderEdition(u.payload, env))
  const older = inFamily.find((u) => isOlderEdition(u.payload, env))
  const want = [current, older].filter((u): u is RetrievedUnit => !!u && !top.includes(u))
  if (!want.length) return top
  const keep = top.slice(0, Math.max(0, k - want.length))
  // Reserved units must not push out each other: drop from the tail only units that are not reserved.
  return [...keep, ...want].sort((a, b) => ranked.indexOf(a) - ranked.indexOf(b))
}
