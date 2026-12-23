/**
 * Query understanding for the chat's document answers (plan S2.3, S2.5).
 *
 * Decides, for one chat message, whether it is answered from the bylaws or
 * the NAS documents and how:
 * - which index (the router, lib/rag/router.ts, via ragSourceFor), or a
 *   follow-up to the previous document answer;
 * - the place (gap B3, lib/rag/place.ts): a bylaws question naming a state
 *   or city is searched in that state's documents only; a state with no
 *   bylaws of its own is told so, never answered from another state's;
 * - the conversation state (gap B12): a follow-up keeps the place, use and
 *   plot of the turn before; what the new message says wins;
 * - the requirement check (gap D7, lib/rag/requirements.ts): a numeric
 *   bylaw question missing its state, plot area or use gets one clarifying
 *   question instead of a guess;
 * - long messages condensed before embedding (gap C6, lib/rag/condense.ts).
 *
 * Pure apart from `statesWithBylaws`, so every branch is unit-tested
 * without Qdrant (tests/unit/understand.test.ts).
 */
import { isFollowUp, questionForAnswer, ragSourceFor, RAG_TOOL, searchQueryFor, type RagAvailability, type RagSource } from './answer'
import { condenseQuery } from './condense'
import { placesIn } from './place'
import { nationalCue, scopeReaderOn } from './scope-reader'
import { analyzeQuery, type QueryConstraints, type TopicKey, type UseKey } from './query-match'
import { checkRequirements, clarifyingQuestion, stateNotIndexedMessage, type Requirement } from './requirements'
import { clarifyV2On } from './answer-v2/flags'
import { clarifyV2Plan } from '@/lib/assistant/clarify-v2/plan'
import { saysDontKnow } from '@/lib/assistant/clarify-v2/policy'
import { wantsAllCases } from './answer-v2/answer-modes'
import { planBylawsV2, type PlanV2Context } from './v2/understand-v2'
import { currentAnswerHooks } from './answer-precedence'

/** What the conversation has resolved so far, stored with each document turn. */
export interface ConversationFilters {
  state?: string
  city?: string
  topics?: TopicKey[]
  uses?: UseKey[]
  /** Plot area in sq m. */
  area?: number
  /** What a clarifying question asked for and is still waiting on. */
  pending?: Requirement[]
}

/** The arguments stored with a document turn's tool call (AssistantMessage.toolCalls). */
export interface DocumentToolArgs {
  query: string
  filters?: ConversationFilters
  /** Clarify v2 slot state (RAG_CLARIFY_V2; lib/assistant/clarify-v2). */
  clarify?: unknown
}

export interface PreviousSearch {
  source: RagSource
  query: string
  filters: ConversationFilters
  /** Clarify v2 slot state, unchecked (read back by lib/assistant/clarify-v2 readState). */
  clarify?: unknown
}

export type DocumentQueryPlan =
  | { kind: 'none' }
  | {
    /** Answered without a search: a clarifying question, or "no bylaws for this state". */
    kind: 'reply'
    source: RagSource
    reason: 'clarify' | 'state-not-indexed'
    text: string
    toolArgs: DocumentToolArgs
  }
  | {
    kind: 'search'
    source: RagSource
    /** The text to search with (merged for a follow-up, condensed when long). */
    query: string
    /** Limit the bylaws search to this state. */
    state?: string
    /** No state, a national instrument asked: search the national (central) documents only. */
    area?: 'central'
    /** The question for the model. */
    question: string
    condensed: boolean
    toolArgs: DocumentToolArgs
  }

const TOPIC_KEYS: readonly TopicKey[] = ['far', 'setback', 'coverage', 'parking', 'height', 'stair', 'basement', 'road', 'ventilation']
const USE_KEYS: readonly UseKey[] = ['residential', 'group_housing', 'commercial', 'healthcare', 'educational', 'industrial', 'hotel', 'assembly', 'fuel']
const REQUIREMENTS: readonly Requirement[] = ['state', 'area', 'use']

const strings = <T extends string>(v: unknown, allowed: readonly T[]): T[] | undefined => {
  if (!Array.isArray(v)) return undefined
  const out = v.filter((x): x is T => typeof x === 'string' && (allowed as readonly string[]).includes(x))
  return out.length ? out : undefined
}

/** Filters read back from storage: anything malformed is dropped, never trusted. */
export function filtersFrom(raw: unknown): ConversationFilters {
  if (!raw || typeof raw !== 'object') return {}
  const r = raw as Record<string, unknown>
  const out: ConversationFilters = {}
  if (typeof r.state === 'string' && r.state.length <= 60) out.state = r.state
  if (typeof r.city === 'string' && r.city.length <= 60) out.city = r.city
  const topics = strings(r.topics, TOPIC_KEYS)
  if (topics) out.topics = topics
  const uses = strings(r.uses, USE_KEYS)
  if (uses) out.uses = uses
  if (typeof r.area === 'number' && Number.isFinite(r.area) && r.area > 0) out.area = r.area
  const pending = strings(r.pending, REQUIREMENTS)
  if (pending) out.pending = pending
  return out
}

/** The search a previous assistant turn ran, from its stored tool calls. */
export function previousSearchFrom(toolCalls: unknown): PreviousSearch | null {
  if (!Array.isArray(toolCalls)) return null
  for (const c of toolCalls as Array<{ name?: unknown; args?: { query?: unknown; filters?: unknown } }>) {
    const source = (Object.keys(RAG_TOOL) as RagSource[]).find((s) => RAG_TOOL[s] === c?.name)
    if (source && typeof c.args?.query === 'string') {
      const clarify = (c.args as { clarify?: unknown }).clarify
      return { source, query: c.args.query, filters: filtersFrom(c.args.filters), ...(clarify !== undefined ? { clarify } : {}) }
    }
  }
  return null
}

/**
 * A reply to the previous bylaws turn that the follow-up rule alone misses:
 * the answer to a clarifying question ("Dehradun", "residential", "200 sq m"),
 * or a short message naming only another place ("and in Lucknow?").
 */
function continuesBylaws(content: string, previous: PreviousSearch): boolean {
  const c = content.trim()
  if (previous.source !== 'bylaws' || !c || c.length > 200) return false
  const q = analyzeQuery(c)
  const supplies = placesIn(c).states.length > 0 || q.area !== null || q.uses.length > 0
  // Clarify v2: "show all cases" or "don't know" answers the pending question too.
  if (previous.filters.pending?.length) return supplies || (clarifyV2On() && (wantsAllCases(c) || saysDontKnow(c)))
  return c.split(/\s+/).length <= 5 && placesIn(c).states.length > 0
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

export interface PlanInput {
  content: string
  previous: PreviousSearch | null
  available: RagAvailability
  /** The states with bylaws of their own in the index (only called when a state is in play). */
  statesWithBylaws: () => Promise<string[]>
  /** Clarify v2 (RAG_CLARIFY_V2): the user-and-conversation scope key and this turn's id. */
  clarifyScope?: string
  turnId?: string
  /** Retrieval v2 only (tests inject these): registry states and the D-18 probe. */
  v2?: Pick<PlanV2Context, 'registryStates' | 'probeStates'>
}

/** Which index this message belongs to, if any, and whether it goes on from the document answer before it. */
export function documentRoute(content: string, previous: PreviousSearch | null, available: RagAvailability): { source: RagSource | null; followUp: boolean } {
  const source = ragSourceFor(content, available)
  const followUp = previous !== null && available[previous.source] && (isFollowUp(content) || continuesBylaws(content, previous))
  return { source: source ?? (followUp ? previous!.source : null), followUp }
}

/** How this message is answered from the documents, if at all. */
export async function planDocumentQuery(input: PlanInput): Promise<DocumentQueryPlan> {
  const { content, previous, available } = input
  const { source, followUp } = documentRoute(content, previous, available)
  if (!source) return { kind: 'none' }
  const continuing = followUp && previous!.source === source
  const merged = searchQueryFor(source, content, continuing ? previous!.query : null)

  if (source === 'nas') {
    const long = condenseQuery(merged)
    return {
      kind: 'search', source, query: long.text, question: long.condensed ? content.trim() : questionForAnswer(content, merged),
      condensed: long.condensed, toolArgs: { query: long.text },
    }
  }

  // ── Bylaws: place, conversation state, requirement check ───────────────
  // Plan S1.06: on retrieval v2 the place is soft and only missing slots are asked (lib/rag/v2/understand-v2.ts).
  // One precedence (lib/rag/answer-precedence.ts): retrieval v2 planner > clarify v2 > v1.
  const planHook = currentAnswerHooks().plan
  if (planHook === 'retrieval-v2') return planBylawsV2({ content, previous, available, source, merged, continuing, questionFor: questionForAnswer, ...input.v2 })
  const here = placesIn(content)
  const named = here.states.length === 1 ? here.states[0] : undefined
  const city = named ? here.matches.find((m) => m.city)?.city : undefined
  // B12: the place carries over from the previous bylaws turn: always for a
  // follow-up, and for a new question that names no place of its own.
  const carried = previous?.source === 'bylaws' && here.states.length === 0 ? previous.filters : undefined
  const state = named ?? carried?.state
  const placeCity = named ? city : carried?.city

  const constraints = analyzeQuery(merged)
  const prior = continuing ? previous!.filters : undefined
  // The stored filters fill what the merged text lost (a use or plot from two turns back).
  const full: QueryConstraints = {
    ...constraints,
    topics: constraints.topics.length ? constraints.topics : prior?.topics ?? [],
    uses: constraints.uses.length ? constraints.uses : prior?.uses ?? [],
    area: constraints.area ?? prior?.area ?? null,
  }

  if (state) {
    const states = await input.statesWithBylaws()
    if (!states.includes(state)) {
      return {
        kind: 'reply', source, reason: 'state-not-indexed', text: stateNotIndexedMessage(content, state, states),
        toolArgs: { query: merged, filters: filtersOf(full, state, placeCity) },
      }
    }
  }

  const check = checkRequirements(content, full, state ?? null, here.states.length > 1)
  // P5 (plan S5.05): clarify v2, one question at a time, never re-asked, "show all cases".
  if (planHook === 'clarify-v2' && input.clarifyScope) {
    const v2 = clarifyV2Plan({ content, merged, previous: continuing || followUp ? previous : null, scope: input.clarifyScope, turnId: input.turnId, check, full, state })
    const filters = filtersOf(full, state ?? v2.state, placeCity, v2.pending)
    if (v2.kind === 'ask') return { kind: 'reply', source, reason: 'clarify', text: v2.text, toolArgs: { query: merged, filters, clarify: v2.clarify } }
    const long2 = condenseQuery(v2.query)
    const st = state ?? v2.state
    return {
      kind: 'search', source, query: long2.text, ...(st ? { state: st } : {}),
      question: `${long2.condensed ? content.trim() : questionForAnswer(content, v2.query)}${v2.allCases ? '\n\nShow all cases.' : ''}`,
      condensed: long2.condensed,
      toolArgs: { query: long2.text, filters, clarify: v2.clarify },
    }
  }
  if (check.missing.length) {
    return {
      kind: 'reply', source, reason: 'clarify', text: clarifyingQuestion(content, full, check),
      toolArgs: { query: merged, filters: filtersOf(full, state, placeCity, check.missing) },
    }
  }

  const long = condenseQuery(merged)
  // RAG_SCOPE_READER=1: no state named or carried, and a national instrument asked: the central documents.
  const central = !state && here.states.length === 0 && scopeReaderOn() && nationalCue(content) !== null
  return {
    kind: 'search', source, query: long.text, ...(state ? { state } : central ? { area: 'central' as const } : {}),
    question: long.condensed ? content.trim() : questionForAnswer(content, merged),
    condensed: long.condensed,
    toolArgs: { query: long.text, filters: filtersOf(full, state, placeCity) },
  }
}
