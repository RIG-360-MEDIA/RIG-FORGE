/**
 * Chat path on retrieval v2 (plan S1.06; RC-X2: the chat would clarify 139
 * of 299 items, not route 22, and say "state not indexed" to 6).
 *
 * ST1.06.01 understanding becomes soft: a place named in THIS message is
 *   never a hard filter (it reaches retrieval v2 through the question text,
 *   where it is a soft boost and a preference pass), so a misread ("MP 2041
 *   Dehradun" as Madhya Pradesh, gap B4; "Set up" as UP) cannot remove the
 *   right documents. The one hard state is the one the user gave in an
 *   EARLIER turn (the conversation slot, I-08); on v2 even that only
 *   excludes documents with a verified other-state tag.
 * ST1.06.02 ask only for truly missing slots (C-12, D-18):
 *   - a slot counts as known when the message, the dropdown or any earlier
 *     bylaws turn gives it;
 *   - the slots each figure needs: FAR use + plot area or road width;
 *     coverage use + plot area; setbacks plot area or road width; height
 *     road width or plot area; parking use (lib/rag/requirements.ts keeps
 *     the waivers: "all states", "any plot size", "any use");
 *   - state missing (D-18, recommended option): one question naming the
 *     states found in the top results, unless only one state (or none)
 *     comes up, or the user asked for every state;
 *   - "state not indexed" only when the REGISTRY has no document for the
 *     state, never by folder name.
 */
import type { RagAvailability, RagSource } from '../answer'
import { condenseQuery } from '../condense'
import { placesIn } from '../place'
import { analyzeQuery, type QueryConstraints, type TopicKey } from '../query-match'
import { checkRequirements, clarifyingQuestion, stateNotIndexedMessage, type Requirement, type RequirementCheck } from '../requirements'
import type { ConversationFilters, DocumentQueryPlan, PreviousSearch } from '../understand'

/** The slots each numeric topic needs beyond the state. `sized`: plot area, or either area or road width. */
export const SLOTS: Partial<Record<TopicKey, { use: boolean; sized: 'area' | 'area-or-road' | null }>> = {
  far: { use: true, sized: 'area-or-road' },
  coverage: { use: true, sized: 'area' },
  setback: { use: false, sized: 'area-or-road' },
  height: { use: false, sized: 'area-or-road' },
  parking: { use: true, sized: null },
}

/** v1's check (waivers, numeric-question test), then only the slots the asked figures need. */
export function checkRequirementsV2(question: string, c: QueryConstraints, state: string | null, severalStates = false): RequirementCheck {
  const v1 = checkRequirements(question, c, state, severalStates)
  if (!v1.numeric) return v1
  const slots = c.topics.map((t) => SLOTS[t]).filter((x): x is NonNullable<typeof x> => !!x)
  const needs = (m: Requirement): boolean => {
    if (m === 'state') return true
    if (m === 'use') return slots.some((x) => x.use)
    return slots.some((x) => x.sized === 'area' || (x.sized === 'area-or-road' && c.road === null))
  }
  const missing = v1.missing.filter(needs)
  return { ...v1, missing, ...(missing.includes('area') ? {} : { regionalUnit: undefined }) }
}

function filtersOf(c: QueryConstraints, state: string | undefined, city: string | undefined, pending?: Requirement[]): ConversationFilters {
  return {
    ...(state ? { state } : {}),
    ...(city ? { city } : {}),
    ...(c.topics.length ? { topics: c.topics } : {}),
    ...(c.uses.length ? { uses: c.uses } : {}),
    ...(c.area !== null ? { area: c.area } : {}),
    ...(pending?.length ? { pending } : {}),
  }
}

export interface PlanV2Context {
  content: string
  previous: PreviousSearch | null
  available: RagAvailability
  source: RagSource
  /** The search text (merged with the previous turn's for a follow-up). */
  merged: string
  continuing: boolean
  questionFor: (content: string, merged: string) => string
  /** States the REGISTRY has documents for (default: lib/rag/v2 registry loader). */
  registryStates?: () => Promise<string[]>
  /** D-18: states of the top results for a search text (default: a retrieval v2 probe). */
  probeStates?: (query: string) => Promise<string[]>
}

const listJoin = (xs: string[], and: string) => (xs.length <= 1 ? xs[0] ?? '' : `${xs.slice(0, -1).join(', ')} ${and} ${xs[xs.length - 1]}`)

export function statesFoundNote(question: string, states: string[]): string {
  const hindi = /\p{Script=Devanagari}/u.test(question)
  return hindi
    ? ` (सबसे निकट नियम इन राज्यों के मिले: ${listJoin(states, 'और')}।)`
    : ` (The closest rules found are from ${listJoin(states, 'and')}.)`
}

export async function planBylawsV2(x: PlanV2Context): Promise<DocumentQueryPlan> {
  const { content, previous, source, merged } = x
  const here = placesIn(content)
  const named = here.states.length === 1 ? here.states[0] : undefined
  const city = named ? here.matches.find((m) => m.city)?.city : undefined
  const prior = previous?.source === 'bylaws' ? previous.filters : undefined
  // Hard only when it came from an earlier turn and this message names no place.
  const chosenState = here.states.length === 0 ? prior?.state : undefined
  const knownState = named ?? prior?.state
  const placeCity = named ? city : prior?.city

  const constraints = analyzeQuery(merged)
  // Known slots from any earlier bylaws turn fill what this message does not say (C-12).
  const full: QueryConstraints = {
    ...constraints,
    topics: constraints.topics.length ? constraints.topics : (x.continuing ? prior?.topics : undefined) ?? [],
    uses: constraints.uses.length ? constraints.uses : prior?.uses ?? [],
    area: constraints.area ?? prior?.area ?? null,
  }

  if (named) {
    const registry = await (x.registryStates ?? defaultRegistryStates)().catch(() => [] as string[])
    // An empty registry list means the registry cannot say: search rather than claim "not indexed".
    if (registry.length && !registry.includes(named)) {
      return {
        kind: 'reply', source, reason: 'state-not-indexed', text: stateNotIndexedMessage(content, named, registry),
        toolArgs: { query: merged, filters: filtersOf(full, named, placeCity) },
      }
    }
  }

  const check = checkRequirementsV2(content, full, knownState ?? null, here.states.length > 1)
  let missing = check.missing
  let note = ''
  if (missing.includes('state')) {
    const found = await (x.probeStates ?? defaultProbeStates)(merged).catch(() => [] as string[])
    if (found.length >= 2) note = statesFoundNote(content, found.slice(0, 5))
    else missing = missing.filter((m) => m !== 'state') // one state or none comes up: search, softly scoped
  }
  if (missing.length) {
    const c = { ...check, missing }
    return {
      kind: 'reply', source, reason: 'clarify', text: clarifyingQuestion(content, full, c) + (missing.includes('state') ? note : ''),
      toolArgs: { query: merged, filters: filtersOf(full, knownState, placeCity, missing) },
    }
  }

  const long = condenseQuery(merged)
  return {
    kind: 'search', source, query: long.text, ...(chosenState ? { state: chosenState } : {}),
    question: long.condensed ? content.trim() : x.questionFor(content, merged),
    condensed: long.condensed,
    toolArgs: { query: long.text, filters: filtersOf(full, knownState, placeCity) },
  }
}

async function defaultRegistryStates(): Promise<string[]> {
  const [{ loadVersionIndex }, { BYLAWS_COLLECTION }, { getOrgId }] = await Promise.all([
    import('../versions'), import('../qdrant'), import('@/lib/tenant-context'),
  ])
  const index = await loadVersionIndex(getOrgId(), BYLAWS_COLLECTION)
  return [...new Set([...index.values()].map((v) => v.jurisdictionState).filter((s): s is string => !!s))].sort()
}

async function defaultProbeStates(query: string): Promise<string[]> {
  const [{ retrieveV2 }, { liveDeps }, { getOrgId }] = await Promise.all([
    import('./retrieve-v2'), import('./qdrant-deps'), import('@/lib/tenant-context'),
  ])
  const r = await retrieveV2({ organizationId: getOrgId(), question: query, limit: 8, settings: { rerankGate: false } }, liveDeps)
  return [...new Set(r.units.flatMap((u) => u.states))]
}
