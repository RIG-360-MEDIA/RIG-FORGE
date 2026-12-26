/**
 * What the talk so far means for the door: does this message belong to it,
 * which turns go along, and which place the last answer was about.
 *
 * The place is kept with the answer it came with (AssistantMessage.toolCalls,
 * where the present search keeps its state and filters too), so it belongs to
 * one conversation of one person and outlives a restart.
 */
import { z } from 'zod'

import { RAG_TOOL, searchQueryFor, type RagSource } from '@/lib/rag/answer'
import { documentRoute, previousSearchFrom } from '@/lib/rag/understand'

import type { Spoken } from './client'
import { plainAnswer } from './format'
import { PLACE, RULES, type DoorPlace, type DoorReply } from './reply'

/** A stored message, as the database gives it; lists are newest first. */
export interface StoredTurn { role: string; content: string; toolCalls: unknown }

const TURNS = 3 // the door reads no more
/** The door takes 64 KB; Hindi needs three bytes a letter. It reads the first 600 letters of an answer. */
const QUESTION_LENGTH = 2000
const ANSWER_LENGTH = 1000
/** The door refuses a longer place name. */
const PLACE_LENGTH = 120

const DOOR_TURN = z.object({ answer: z.number().nullish(), asked: z.boolean(), place: PLACE.nullable(), rules: RULES.optional() })
type DoorTurn = z.infer<typeof DOOR_TURN>

/** What the door said in this turn, if it was the door that answered. */
export function doorTurnFrom(toolCalls: unknown): DoorTurn | null {
  if (!Array.isArray(toolCalls)) return null
  for (const call of toolCalls as Array<{ args?: { door?: unknown } } | null>) {
    const turn = DOOR_TURN.safeParse(call?.args?.door)
    if (turn.success) return turn.data
  }
  return null
}

export interface StoredCall {
  name: string
  args: { query: string; door: DoorTurn }
  result: Record<string, unknown>
  errored: false
}

/** Its own name: the present search must not go on from a list of the app. */
export const APP_TOOL = 'forge_app_facts'

const stored = (plan: DoorPlan, door: DoorTurn, passages: number): StoredCall =>
  ({ name: plan.app ? APP_TOOL : RAG_TOOL[plan.source], args: { query: plan.query, door }, result: { passages }, errored: false })

/** Stored under the name of the present search, so that search can go on from here too. */
export function callOf(plan: DoorPlan, reply: DoorReply): StoredCall {
  return stored(plan, { answer: reply.answer ?? null, asked: reply.status === 'ask', place: reply.place ?? null, ...(reply.rules ? { rules: reply.rules } : {}) }, reply.parts.length + (reply.facts?.length ?? 0))
}

/** Nothing was found out: the talk stays where it was, and "try again" goes to the door. */
export function callOfBroken(plan: DoorPlan): StoredCall {
  return stored(plan, { answer: null, asked: true, place: plan.place }, 0)
}

/** The place of the last answer of the door, unless the present search answered since: that may have been about another one. */
function placeOf(earlier: readonly StoredTurn[]): DoorPlace | null {
  for (const turn of earlier) {
    const door = doorTurnFrom(turn.toolCalls)
    if (door) return door.place && door.place.name.length <= PLACE_LENGTH && door.place.not_held.length <= PLACE_LENGTH ? door.place : null
    if (previousSearchFrom(turn.toolCalls)) return null
  }
  return null
}

/** At most `length` letters, never half of one. */
const cut = (text: string, length: number): string => text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '')

const fromApp = (toolCalls: unknown): boolean =>
  Array.isArray(toolCalls) && (toolCalls as Array<{ name?: unknown } | null>).some((call) => call?.name === APP_TOOL)

function turnsOf(earlier: readonly StoredTurn[]): Spoken[] {
  const turns: Spoken[] = []
  for (let i = 0; i < earlier.length - 1 && turns.length < TURNS; i++) {
    const [answer, question] = [earlier[i]!, earlier[i + 1]!]
    if (answer.role !== 'ASSISTANT' || question.role !== 'USER') continue
    // A list of the app is titles and names people typed: it never goes to a model again.
    const said = fromApp(answer.toolCalls) ? '(a list from the app)' : plainAnswer(answer.content)
    turns.push({ question: cut(question.content, QUESTION_LENGTH), answer: cut(said, ANSWER_LENGTH) })
  }
  return turns.reverse()
}

const OTHER_BUSINESS = /\b(?:thanks?|thank you|hi|hello|hey|help|cancel|stop|never ?mind|forget it|tasks?|tickets?|e-?mails?|calendar|meetings?|github|remind|(?:my|our) projects?)\b/i

/** The door asked for something: is this short message what it asked for ("9 metres", "a new building")? */
export function answersBack(content: string): boolean {
  const c = content.trim()
  return c.length > 0 && c.length <= 200 && !OTHER_BUSINESS.test(c)
}

const SHOWN = /\b(?:show|find|give|send|get|share|see|look(?:ing)? for|dikhao|dikhaiye|dikha|bhejo|chahiye)\b|दिखा|भेजो|चाहिए/i
const OF_THE_OFFICE = /\b(?:photos?|photographs?|pictures?|pics?|images?|renders?|renderings?|tasveer(?:en)?|videos?|walk ?throughs?|recordings?|drawings?|dwgs?|dxf|autocad|naksh[ae]|(?:floor|site|working|structural|electrical|plumbing) plans?|elevations?|(?<!rules? (?:for|on|of) (?:the )?)layouts?|sketch(?:es)?|revit|rvt|sketchup|skp|3 ?d models?)\b|फ़?ोटो|फोटो|तस्वीर|वीडियो|नक्श/i
const APP_WORDS = /\b(?:tasks?|tickets?|projects?|overdue|deadlines?|payments?|fees?|outstanding|team ?members?|who(?:'s| is| are)? (?:not )?(?:on|working)|how many (?:people|members)|meetings?|calendar|appointments?|inbox|(?:my|unread|new|latest) e?-?mails?|e?-?mails? from|kaam)\b|मीटिंग|काम|टास्क|प्रोजेक्ट|भुगतान|बकाया/i
const CHANGE = /^\s*(?:please |pls |can you |could you )?(?:create|make|add|assign|mark|set|update|change|delete|remove|archive|close|cancel|raise|send|remind|log|draft|write)\b|\b(?:bana ?do|kar ?do|daal ?do|hata ?do)\b/i

/** "How many tasks are late?": a question about what the app itself holds. Changes stay with the chat as it is. */
export function wantsAppFacts(content: string): boolean {
  const c = content.trim()
  return c.length <= 300 && APP_WORDS.test(c) && !CHANGE.test(c)
}

const TO_DO = /\b(?:upload|delete|remove|create|make|draw|generate|design|add|assign|tasks?|tickets?|profile|e-?mails?)\b/i

/** "Show me photos of the lake villa": the engine finds photos, drawings, models and films of the office. */
export function wantsFiles(content: string): boolean {
  const c = content.trim()
  return c.length <= 300 && SHOWN.test(c) && OF_THE_OFFICE.test(c) && !TO_DO.test(c)
}

export interface DoorPlan {
  source: RagSource
  /** The question with what it takes over from the one before, for the present search if the next turn falls back. */
  query: string
  before: Spoken[]
  place: DoorPlace | null
  /** Asked for what the app holds: the door answers only if app facts do. */
  app: boolean
}

/** Null: not a question about rules or papers; the chat goes on as always. */
export function planFor(content: string, earlier: readonly StoredTurn[]): DoorPlan | null {
  const previous = previousSearchFrom(earlier[0]?.toolCalls)
  // The door answers from the rules and the office files in one go.
  const route = documentRoute(content, previous, { bylaws: true, nas: true })
  const goesOn = previous !== null && doorTurnFrom(earlier[0]?.toolCalls)?.asked === true && answersBack(content)
  const source = route.source ?? (goesOn ? previous.source : wantsFiles(content) ? 'nas' : null)
  if (!source) return wantsAppFacts(content) ? { source: 'nas', query: content.trim(), before: turnsOf(earlier), place: placeOf(earlier), app: true } : null
  const continuing = previous !== null && previous.source === source && (route.followUp || goesOn)
  return { source, query: searchQueryFor(source, content, continuing ? previous.query : null), before: turnsOf(earlier), place: placeOf(earlier), app: false }
}
