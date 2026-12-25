/**
 * The new chat engine for the app: the only file the chats import. Off unless
 * FORGE_DOOR is "on" and the organisation has an entry (./config).
 */
import { prisma } from '@/lib/db'
import { RAG_TOOL } from '@/lib/rag/answer'
import { logRagQuery } from '@/lib/rag/query-log'
import { getOrgId } from '@/lib/tenant-context'

import { askDoor, type ChatQuestion, type DoorAnswer } from './chat'
import { openDoor } from './client'
import { doorFor } from './config'
import type { StoredTurn } from './talk'
import { tellAdmins } from './wrong'
import { askDoorInTeam, type TeamMember, type TeamMessage } from './team'

export { holdsOfficeText } from './team'

const RECENT = 9 // the question itself and four turns before it
/** A silent line may be cut on the way: say something at least this often. */
const ALIVE_MS = 15_000

async function recent(conversationId: string): Promise<StoredTurn[]> {
  return prisma.assistantMessage.findMany({
    where: { conversationId, role: { in: ['USER', 'ASSISTANT'] } },
    orderBy: { createdAt: 'desc' },
    take: RECENT,
    select: { role: true, content: true, toolCalls: true },
  })
}

/** Null: answer it as always. */
export function askForgeDoor(q: ChatQuestion): Promise<DoorAnswer | null> {
  return askDoor(q, { access: doorFor, open: openDoor, recent, report: tellAdmins })
}

type Write = (frame: Record<string, unknown>) => void

/** Tells the steps when they change, and otherwise often enough to keep the line open. */
function progress(write: Write): (steps: string[]) => void {
  let last = ''
  let at = 0
  return (steps) => {
    const now = steps.join('\n')
    if (now === last && Date.now() - at < ALIVE_MS) return
    last = now
    at = Date.now()
    // The person closed the chat: the answer is still fetched and kept for the next visit.
    try { write({ type: 'progress', steps }) } catch { /* nobody listens any more */ }
  }
}

export interface WebAnswer {
  text: string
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
  const queryLogId = got.outcome === 'answered' || got.outcome === 'not_found' ? { queryLogId: logId } : {}
  return {
    text,
    done: { type: 'done', provider, model, fallback: false, latencyMs, pendingActions: [], toolsUsed: [RAG_TOOL[source]], ...queryLogId },
    saved: { provider, model, latencyMs, toolCalls: got.toolCalls.map((c) => ({ ...c, result: { ...c.result, ...queryLogId } })) },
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
