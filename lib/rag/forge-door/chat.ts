/**
 * One chat question for the new engine. Null means "answer it as always": the
 * switch is off, or it is no question about rules or papers. With the switch on
 * nothing else goes back to the old library: a door in trouble and a state that
 * is not held yet are said as what they are. An honest "not found" for a state
 * it holds is an answer, and so is "a part of me is not working".
 */
import type { DoorSource } from './reply'
import type { QueryOutcome } from '@/lib/rag/query-log'
import type { RagSource } from '@/lib/rag/answer'

import type { Door } from './client'
import type { DoorAccess } from './config'
import { allowedAsks } from './facts/asks'
import { grantSecret, makeGrant } from './facts/grant'
import { LIBRARY_AWAY, libraryTrouble, notHeld } from './library'
import { formatReply, type FormatOptions } from './format'
import { officeReaders, type FoldersOf } from './readers'
import type { DoorReply } from './reply'
import { viewOf, type AnswerView } from './view'
import { isWrongReport, REPORTED, type WrongReport } from './wrong'
import { callOf, callOfBroken, doorTurnFrom, planFor, type DoorPlan, type StoredCall, type StoredTurn } from './talk'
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
  /** The same answer in separate fields. Missing when the library gave nothing. */
  view?: AnswerView
}

export interface ChatDeps {
  access: (organizationId: string) => DoorAccess | null
  open: (access: DoorAccess) => Door
  /** The last messages of the conversation, newest first; the first one is the question itself. */
  recent: (conversationId: string) => Promise<StoredTurn[]>
  clock?: Pick<WaitOptions, 'now' | 'sleep'>
  /** The folders of the office drive that are shut for a person; the app's own rules when missing. */
  foldersOf?: FoldersOf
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

/** A question for the app itself that the engine has no fact for: the chat goes on with the app's own tools. Never a word of the question. */
function leaveToApp(why: string): null {
  console.warn(`[forge-door] left to the tools of the app: ${why}`)
  return null
}

export async function askDoor(q: ChatQuestion, deps: ChatDeps): Promise<DoorAnswer | null> {
  const access = deps.access(q.organizationId)
  if (!access || q.question.length > LONGEST_QUESTION) return null
  const now = deps.clock?.now ?? Date.now
  const started = now()
  let plan: DoorPlan | null = null
  /** The library gave nothing: said as it is, never answered from anywhere else. */
  const away = (why: string, about: DoorPlan, text = LIBRARY_AWAY): DoorAnswer => {
    console.warn(`[forge-door] no answer, the person was told so: ${why}`)
    return { text, outcome: 'unavailable', source: about.source, provider: 'door', model: 'forge-door', latencyMs: now() - started, toolCalls: [callOfBroken(about)] }
  }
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
    plan = planFor(q.question, earlier)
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
        readers: await officeReaders(readers, deps.foldersOf), question: q.question, before: plan.before, ...(plan.place ? { place: plan.place } : {}),
        ...(grant ? { grant } : {}), ...(plan.app ? { app_only: true } : {}),
      },
      { ...deps.clock, onSteps: q.onSteps },
    )
    const always = { source: plan.source, provider: 'door' as const, latencyMs: now() - started }
    if (got.kind === 'broken') return away('a part of the engine was down', plan, NOT_WORKING)
    if (got.kind !== 'done') {
      const why = `${got.kind}${got.code ? ` (${got.code})` : ''}`
      return plan.app ? leaveToApp(why) : away(why, plan)
    }
    const { reply } = got
    // The picker without its model asks which question is meant: nothing was looked up, so no library is involved.
    const askedBack = reply.status === 'ask' && reply.answer === null && reply.parts.length === 0 && reply.facts.length === 0
    // Asked only for what the app holds: any other kind of answer is left to the chat of the app.
    if (plan.app && reply.facts.length === 0 && !askedBack) return leaveToApp('it has no app fact for this')
    // A reply of app facts needs no library.
    const wrong = askedBack || (!reply.library && reply.facts.length > 0) ? null : libraryTrouble(reply.library, access.library)
    if (wrong) return away(wrong, plan)
    if (reply.status === 'no_model') return away('its answer writer is away', plan, NOT_WORKING)
    if (!reply.held && reply.parts.length === 0 && reply.pictures.length === 0 && reply.facts.length === 0) {
      return { ...always, text: notHeld(reply.place?.name), outcome: 'not_found', model: 'forge-door', toolCalls: [callOf(plan, reply)] }
    }
    // Something else answered it, a rule of the whole country or an office file: the person must know that no rule of the state is behind it.
    if (!reply.held) reply.warnings.unshift(notHeld(reply.place?.name))
    return {
      ...always,
      text: formatReply(reply, q.format),
      view: viewOf(reply),
      ...(reply.facts.some((f) => OWN.includes(f.from)) ? { kept: formatReply(reply, { ...q.format, keep: true }) } : {}),
      outcome: OUTCOME[reply.status],
      model: onlyOfficialPapers(reply) ? 'forge-door' : 'nas-forge-door',
      toolCalls: [callOf(plan, reply)],
    }
  } catch (e) {
    const why = e instanceof Error ? e.name : 'unknown error' // the message could hold words of the question
    return plan && !plan.app ? away(why, plan) : leaveToApp(why)
  }
}
