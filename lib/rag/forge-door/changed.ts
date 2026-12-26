/**
 * Tells people when a rule they used has changed. The rules behind each answer
 * are kept with the message; the door is asked which later papers change them
 * now, and what is new since the answer becomes one notice for that person.
 */
import { prisma } from '@/lib/db'

import { openDoor, type Door } from './client'
import { doorFor, type DoorAccess } from './config'
import { pageLink } from './pages'
import { readerFor } from './readers'
import type { RulesUsed } from './reply'
import { doorTurnFrom } from './talk'

const BACK_DAYS = 90
const MOST_PIECES = 200

export interface Used { userId: string; rules: RulesUsed }
export interface Notice { userId: string; title: string; body: string; linkTo: string }

export interface ChangedDeps {
  access: (organizationId: string) => DoorAccess | null
  open: (access: DoorAccess) => Door
  /** Rules behind the answers of the last weeks, only of people who are still active staff. */
  used: (since: Date) => Promise<Used[]>
  /** The links this person was already told about. */
  told: (userId: string, links: string[]) => Promise<string[]>
  tell: (notices: Notice[]) => Promise<void>
}

export async function tellOfChanges(organizationId: string, deps: ChangedDeps, now: Date = new Date()): Promise<number> {
  const access = deps.access(organizationId)
  if (!access) return 0
  const door = deps.open(access)
  const byUser = new Map<string, RulesUsed[]>()
  for (const { userId, rules } of await deps.used(new Date(now.getTime() - BACK_DAYS * 24 * 60 * 60_000))) {
    byUser.set(userId, [...(byUser.get(userId) ?? []), rules])
  }
  let sent = 0
  for (const [userId, answers] of byUser) {
    const pieces = new Map(answers.flatMap((a) => a.pieces).map((p) => [p.piece, p]))
    const known = new Set(answers.flatMap((a) => a.changes))
    const got = await door.changed([readerFor({ id: userId })], [...pieces.keys()].slice(0, MOST_PIECES))
    if (got.kind !== 'changes') continue // the office box is away: next night
    const fresh = new Map(got.changes.filter((c) => !known.has(c.piece) && pieces.has(c.for)).map((c) => [c.piece, c]))
    const notices: Notice[] = [...fresh.values()].map((change) => {
      const old = pieces.get(change.for)!
      return {
        userId,
        title: 'A rule you used has changed',
        body: `A later paper changes ${change.clause ? `clause ${change.clause} of ` : ''}${old.paper.slice(0, 160)}${old.page ? `, page ${old.page}` : ''}. Open it and check your figure.`,
        linkTo: pageLink({ origin: 'law', piece: change.piece }),
      }
    })
    const before = new Set(await deps.told(userId, notices.map((n) => n.linkTo)))
    const news = notices.filter((n) => !before.has(n.linkTo))
    if (news.length > 0) await deps.tell(news)
    sent += news.length
  }
  return sent
}

const TITLE = 'A rule you used has changed'

/** Against the app's own tables. Call inside the organisation's context. */
export const appDeps: ChangedDeps = {
  access: doorFor,
  open: openDoor,
  used: async (since) => {
    const messages = await prisma.assistantMessage.findMany({
      where: { role: 'ASSISTANT', createdAt: { gte: since }, conversation: { user: { isActive: true, OR: [{ customRoleId: null }, { customRole: { isExternal: false } }] } } },
      select: { toolCalls: true, conversation: { select: { userId: true } } },
    })
    return messages.flatMap((m) => {
      const rules = doorTurnFrom(m.toolCalls)?.rules
      return rules ? [{ userId: m.conversation.userId, rules }] : []
    })
  },
  told: async (userId, links) => (await prisma.notification.findMany({ where: { userId, title: TITLE, linkTo: { in: links } }, select: { linkTo: true } })).map((n) => n.linkTo ?? ''),
  tell: async (notices) => { await prisma.notification.createMany({ data: notices.map((n) => ({ ...n, type: 'ADMIN_MESSAGE' as const })) }) },
}
