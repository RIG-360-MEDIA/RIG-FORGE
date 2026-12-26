/**
 * The new chat engine for the app: the only file the chats import. Off unless
 * FORGE_DOOR is "on" and the organisation has an entry (./config).
 */
import { progress } from './early'
import { prisma } from '@/lib/db'
import { isAssistantEnabled } from '@/lib/llm/provider'
import { RAG_TOOL } from '@/lib/rag/answer'
import { logRagQuery } from '@/lib/rag/query-log'
import { getOrgId } from '@/lib/tenant-context'

import { askDoor, type ChatQuestion, type DoorAnswer } from './chat'
import { openDoor } from './client'
import { chatIsOn, doorFor } from './config'
import type { StoredTurn } from './talk'
import { tellAdmins } from './wrong'
import { keptView } from './view'
import { askDoorInTeam, type TeamMember, type TeamMessage } from './team'

export { holdsOfficeText } from './team'

const RECENT = 9 // the question itself and four turns before it
/** A silent line may be cut on the way: say something at least this often. */

async function recent(conversationId: string): Promise<StoredTurn[]> {
  return prisma.assistantMessage.findMany({
    where: { conversationId, role: { in: ['USER', 'ASSISTANT'] } },
    orderBy: { createdAt: 'desc' },
    take: RECENT,
    select: { role: true, content: true, toolCalls: true },
  })
}

/** With it on, nothing of the app reads or fills the old library. */
export const forgeDoorOn = (): boolean => doorFor(getOrgId()) !== null

/** Our own model answers too: with the door on the chats need no outside key. */
export const assistantOn = (): boolean => chatIsOn(getOrgId(), isAssistantEnabled())

/** Null: answer it as always. */
export function askForgeDoor(q: ChatQuestion): Promise<DoorAnswer | null> {
  return askDoor(q, { access: doorFor, open: openDoor, recent, report: tellAdmins })
}

type Write = (frame: Record<string, unknown>) => void

export interface WebAnswer {
  text: string
  /** Set: stored instead of `text`. */
  kept?: string
  /** The last frame of the stream. */
  done: Record<string, unknown>
  /** What is stored with the message. */
  saved: { provider: string; model: string; latencyMs: number; toolCalls: unknown[] }
}

/** For the web chat (app/api/assistant/message). Null: answer it as always. */
export async function answerThroughDoor(q: { userId: string; conversationId: string; question: string; write: Write }): Promise<WebAnswer | null> {
  const organizationId = getOrgId()
  const got = await askForgeDoor({ organizationId, user: { id: q.userId }, conversationId: q.conversationId, question: q.question, onSteps: progress(q.write) })
  if (!got) return null
  const { text, provider, model, latencyMs, source } = got
  const logId = logRagQuery({ organizationId, userId: q.userId, route: 'chat_docs', source, question: q.question, outcome: got.outcome, provider, model, latencyMs })
  // As with the present search: an answer can be rated, a question back or "try again" cannot.
  // Nothing about somebody's own mail or calendar can be rated: nothing of it goes to anybody else.
  const queryLogId = !got.kept && (got.outcome === 'answered' || got.outcome === 'not_found') ? { queryLogId: logId } : {}
  return {
    text,
    ...(got.kept ? { kept: got.kept } : {}),
    done: { type: 'done', provider, model, fallback: false, latencyMs, pendingActions: [], toolsUsed: [RAG_TOOL[source]], ...queryLogId, ...(got.view ? { view: got.view } : {}) },
    saved: { provider, model, latencyMs, toolCalls: got.toolCalls.map((c) => ({ ...c, result: { ...c.result, ...queryLogId, ...(got.view ? { view: keptView(got.view) } : {}) } })) },
  }
}

async function membersOf(conversationId: string): Promise<TeamMember[]> {
  const rows = await prisma.conversationMember.findMany({
    where: { conversationId },
    select: { user: { select: { id: true, isActive: true, customRole: { select: { isExternal: true } } } } },
  })
  return rows.map(({ user }) => ({ id: user.id, isActive: user.isActive, isExternal: user.customRole?.isExternal === true }))
}

const messagesOf = (conversationId: string): Promise<TeamMessage[]> => prisma.chatMessage.findMany({
  where: { conversationId, deletedAt: null, type: 'TEXT' },
  orderBy: { createdAt: 'desc' },
  take: RECENT,
  select: { kind: true, content: true, senderId: true },
})

/** For a team chat (lib/chat/forgie.ts). Null: answer it as always. */
export function askForgeDoorInTeam(conversationId: string, userId: string): Promise<DoorAnswer | null> {
  return askDoorInTeam(
    { organizationId: getOrgId(), conversationId, userId, site: process.env.NEXT_PUBLIC_APP_URL },
    { access: doorFor, open: openDoor, members: membersOf, messages: messagesOf, report: tellAdmins },
  )
}
