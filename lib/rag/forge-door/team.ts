/**
 * The new chat engine in a team chat. Everybody in the chat reads the answer, so
 * everybody is named to the door. Null means "answer it as always".
 */
import { askDoor, type ChatDeps, type DoorAnswer } from './chat'
import { privateIn } from './facts/asks'
import { answersBack, type StoredTurn } from './talk'

export const PRIVATE_ONLY = 'Payments, your calendar and your mail I answer only in a private chat with me, not in a team chat.'
const MOST_READERS = 30 // the door takes no more
/** Stands in every answer that shows a page of the firm's own papers. */
const OWN_PAGE = /\/api\/forge-door\/page\?origin=(?!law\b)/
/** Stands under every list of the app (./format). */
const OWN_LIST = /\bFrom Forge (?:projects|tasks|tickets|people|payments|calendar|mail)\b/

export interface TeamMember { id: string; isActive: boolean; isExternal: boolean }
export interface TeamMessage { kind: string; content: string; senderId: string | null }

export const withoutMention = (text: string): string => text.replace(/@forgie\b[,:]?/gi, ' ').replace(/\s+/g, ' ').trim()

/** Text of office files may only go to our own model. True for an earlier answer that may hold some. */
export const holdsOfficeText = (content: string): boolean => OWN_PAGE.test(content) || OWN_LIST.test(content)

/** Everybody but the one who asks. Null: somebody from outside reads along, or there are too many to name. */
export function othersIn(members: readonly TeamMember[], asker: string): Array<{ id: string }> | null {
  if (members.some((m) => m.isExternal) || !members.some((m) => m.id === asker && m.isActive)) return null
  const others = members.filter((m) => m.isActive && m.id !== asker).map(({ id }) => ({ id }))
  return others.length < MOST_READERS ? others : null
}

/** A team chat keeps no search with its messages, so only the words of the last turns go along. */
export function turnsOfTeam(newestFirst: readonly TeamMessage[]): StoredTurn[] {
  return newestFirst.map((m) => m.kind === 'FORGIE'
    ? { role: 'ASSISTANT', content: m.content, toolCalls: null }
    : { role: 'USER', content: withoutMention(m.content), toolCalls: null })
}

export interface TeamDeps extends Omit<ChatDeps, 'recent'> {
  members: (conversationId: string) => Promise<TeamMember[]>
  messages: (conversationId: string) => Promise<TeamMessage[]>
}

export interface TeamQuestion { organizationId: string; conversationId: string; userId: string; site?: string }

export async function askDoorInTeam(q: TeamQuestion, deps: TeamDeps): Promise<DoorAnswer | null> {
  if (!deps.access(q.organizationId)) return null
  // From the last message of the one who asks: somebody else may have written since.
  const all = await deps.messages(q.conversationId)
  const newestFirst = all.slice(all.findIndex((m) => m.senderId === q.userId && m.kind === 'USER'))
  const question = withoutMention(newestFirst[0]?.senderId === q.userId ? newestFirst[0].content : '')
  // Payments, calendar and mail are never answered into a team chat, and are not left to the old tools.
  const before = newestFirst.slice(1).find((m) => m.kind === 'FORGIE')?.content
  if (question && (privateIn(question).size > 0 || (before === PRIVATE_ONLY && answersBack(question)))) {
    return { text: PRIVATE_ONLY, outcome: 'answered', source: 'nas', provider: 'door', model: 'forge-door', latencyMs: 0, toolCalls: [] }
  }
  const others = question ? othersIn(await deps.members(q.conversationId), q.userId) : null
  if (!others) return null
  const got = await askDoor(
    { organizationId: q.organizationId, user: { id: q.userId }, alsoSeenBy: others, conversationId: q.conversationId, question, format: { style: 'plain', site: q.site } },
    { ...deps, recent: async () => turnsOfTeam(newestFirst) },
  )
  // Without its page link nobody could tell later that this message holds office text.
  return got && got.model === 'nas-forge-door' && !holdsOfficeText(got.text) ? null : got
}
