/**
 * One chat question for the new engine. Null means "answer it as always": the
 * switch is off, it is no question about rules or papers, the door is in
 * trouble, or its library does not hold the state yet. An honest "not found"
 * for a state it holds is an answer, and so is "a part of me is not working".
 */
import type { DoorSource } from './reply'
import type { QueryOutcome } from '@/lib/rag/query-log'
import type { RagSource } from '@/lib/rag/answer'

import type { Door } from './client'
import type { DoorAccess } from './config'
import { allowedAsks } from './facts/asks'
import { grantSecret, makeGrant } from './facts/grant'
import { formatReply, type FormatOptions } from './format'
import { readerFor } from './readers'
import type { DoorReply } from './reply'
import { isWrongReport, REPORTED, type WrongReport } from './wrong'
import { callOf, callOfBroken, doorTurnFrom, planFor, type StoredCall, type StoredTurn } from './talk'
import { askAndWait, type WaitOptions } from './wait'

export interface ChatQuestion {
  organizationId: string
  /** The one who asks. Never an external (client) account. */
  user: { id: string }
  /** Everybody else who will see the answer: it then holds only what all of them may see. None of them external. */
  alsoSeenBy?: ReadonlyArray<{ id: string }>
  conversationId: string
  question: string
  format?: FormatOptions
  onSteps?: (steps: string[], pages?: DoorSource[]) => void
}

export interface DoorAnswer {
  text: string
  /** Set: this is stored instead of `text`, which holds the person's own mail or calendar. */
  kept?: string
  outcome: QueryOutcome
  source: RagSource
  provider: 'door'
  /** Starts with "nas" when text of office files may be in it: later turns then stay on our own model (lib/llm/egress.ts). */
  model: 'forge-door' | 'nas-forge-door'
  latencyMs: number
  toolCalls: StoredCall[]
}

export interface ChatDeps {
  access: (organizationId: string) => DoorAccess | null
  open: (access: DoorAccess) => Door
  /** The last messages of the conversation, newest first; the first one is the question itself. */
  recent: (conversationId: string) => Promise<StoredTurn[]>
  clock?: Pick<WaitOptions, 'now' | 'sleep'>
  /** Tells a person that a figure looks wrong. */
  report?: (report: WrongReport) => Promise<boolean>
}

const OWN = ['mail', 'calendar']
const FROM_OWN = /\bFrom Forge (?:mail|calendar)\b/
const FROM_APP = /\bFrom Forge [a-z]+\b/
export const NOT_PASSED_ON = 'That came from your own calendar or mail, so I pass nothing on to anybody. Please check it in Google itself.'
const LONGEST_QUESTION = 4000 // the door refuses more
/** Never worded like "not found": nobody knows yet whether it is in the papers. */
export const NOT_WORKING = 'Something is not working right now, so I could not look this up. Please try again in a few minutes.'
const OUTCOME: Record<'answered' | 'ask' | 'not_found' | 'pictures', QueryOutcome> = { answered: 'answered', pictures: 'answered', ask: 'clarify', not_found: 'not_found' }

function onlyOfficialPapers(reply: DoorReply): boolean {
  if (reply.pictures.length > 0 || reply.facts.length > 0 || reply.status === 'pictures') return false
  const sources = reply.parts.flatMap((p) => p.source.origin === 'sum' ? p.based_on : [p.source, ...p.based_on])
  return sources.length > 0 && sources.every((s) => s.origin === 'law')
}

/** An empty library, or not the one that is meant, must never answer "not found". A reply of app facts needs none. */
function libraryTrouble(reply: DoorReply, meant: string | undefined): string | null {
  if (!reply.library) return meant && reply.facts.length === 0 ? 'it did not say which library it holds' : null
  if (reply.library.states === 0) return 'its library is empty'
  return meant && reply.library.name !== meant ? 'it holds another library than the one that is meant' : null
}

/** Says why the present search answers instead. Never a word of the question. */
function goBack(why: string): null {
  console.warn(`[forge-door] answered by the present search: ${why}`)
  return null
}

export async function askDoor(q: ChatQuestion, deps: ChatDeps): Promise<DoorAnswer | null> {
  const access = deps.access(q.organizationId)
  if (!access || q.question.length > LONGEST_QUESTION) return null
  const now = deps.clock?.now ?? Date.now
  const started = now()
  try {
    const earlier = (await deps.recent(q.conversationId)).slice(1)
    if (deps.report && isWrongReport(q.question)) {
      const at = earlier.findIndex((turn) => turn.role === 'ASSISTANT')
      const last = earlier[at]
      // Only about an answer of this engine; the present search has its own buttons.
      if (last && (doorTurnFrom(last.toolCalls) || last.content.includes('/api/forge-door/'))) {
        const said = (text: string): DoorAnswer => ({ text, outcome: 'answered', source: 'bylaws', provider: 'door', model: 'forge-door', latencyMs: now() - started, toolCalls: [] })
        // Somebody's own mail or calendar is passed on to nobody; a list of the app only as the question asked.
        if (FROM_OWN.test(last.content)) return said(NOT_PASSED_ON)
        const about = FROM_APP.test(last.content) ? `the question was: ${earlier[at + 1]?.content ?? ''}` : `about the answer: ${last.content}`
        if (await deps.report({ organizationId: q.organizationId, userId: q.user.id, about: `${q.question} | ${about}` })) return said(REPORTED)
      }
    }
    const plan = planFor(q.question, earlier)
    if (!plan) return null
    const readers = [q.user, ...(q.alsoSeenBy ?? [])]
    const secret = grantSecret()
    const grant = secret ? makeGrant(secret, {
      firm: access.firm, org: q.organizationId, readers: readers.map((r) => r.id),
      asks: allowedAsks(q.question, q.alsoSeenBy === undefined), private: q.alsoSeenBy === undefined,
    }, now()) : null
    const got = await askAndWait(
      deps.open(access),
      {
        readers: readers.map(readerFor), question: q.question, before: plan.before, ...(plan.place ? { place: plan.place } : {}),
        ...(grant ? { grant } : {}), ...(plan.app ? { app_only: true } : {}),
      },
      { ...deps.clock, onSteps: q.onSteps },
    )
    const always = { source: plan.source, provider: 'door' as const, latencyMs: now() - started }
    if (got.kind === 'broken') {
      console.warn('[forge-door] a part of the engine was down; the person was told to try again')
      return { ...always, text: NOT_WORKING, outcome: 'unavailable', model: 'forge-door', toolCalls: [callOfBroken(plan)] }
    }
    if (got.kind !== 'done') return goBack(`${got.kind}${got.code ? ` (${got.code})` : ''}`)
    const { reply } = got
    // The picker without its model asks which question is meant: nothing was looked up, so no library is involved.
    const askedBack = reply.status === 'ask' && reply.answer === null && reply.parts.length === 0 && reply.facts.length === 0
    const wrong = askedBack ? null : libraryTrouble(reply, access.library)
    if (wrong) return goBack(wrong)
    // Asked only for what the app holds: any other kind of answer is left to the chat of the app.
    if (plan.app && reply.facts.length === 0 && !askedBack) return goBack('it has no app fact for this')
    if (!reply.held) return goBack('the library does not hold this state yet')
    if (reply.status === 'no_model') return goBack(plan.app ? 'it has no app fact for this' : 'its answer writer is away')
    return {
      ...always,
      text: formatReply(reply, q.format),
      ...(reply.facts.some((f) => OWN.includes(f.from)) ? { kept: formatReply(reply, { ...q.format, keep: true }) } : {}),
      outcome: OUTCOME[reply.status],
      model: onlyOfficialPapers(reply) ? 'forge-door' : 'nas-forge-door',
      toolCalls: [callOf(plan, reply)],
    }
  } catch (e) {
    return goBack(e instanceof Error ? e.name : 'unknown error') // the message could hold words of the question
  }
}
