/**
 * What the people who will read an answer may see, taken from the database now,
 * not from a token. In a group only what every one of them may see.
 * The rules are those of the app's own routes (app/api/tasks, tickets and users, lib/payments),
 * not the wider ones of the old chat. Payments, calendar and mail: private chats only.
 */
import type { Prisma } from '@prisma/client'

import { prisma } from '@/lib/db'
import { excludeHiddenUsersWhere } from '@/lib/hidden-users'
import { orgHasFeature } from '@/lib/org-features'
import { resolveCapabilities } from '@/lib/permissions'
import { isAdminRole } from '@/lib/roles'

export interface Viewer {
  /** The one who asks: "my tasks". */
  asker: { id: string; name: string }
  projects: Prisma.ProjectWhereInput
  tasks: Prisma.TaskWhereInput
  tickets: Prisma.TicketWhereInput
  /** Who may be named or listed. */
  people: Prisma.UserWhereInput
  payments: boolean
  /** Only the one who asks will read the answer: their own calendar and mail may be read. */
  alone: boolean
}

const member = (userId: string): Prisma.ProjectWhereInput => ({ members: { some: { userId } } })

/** Null: somebody is unknown, switched off or a client account. Then nothing is given out. Call inside runWithOrg. */
export async function viewerFor(organizationId: string, readers: readonly string[], isPrivate: boolean): Promise<Viewer | null> {
  const users = await prisma.user.findMany({
    where: { id: { in: [...readers] }, isActive: true },
    select: { id: true, name: true, role: true, customRole: { select: { permissions: true, isExternal: true } } },
  })
  const byId = new Map(users.map((u) => [u.id, u]))
  const all = readers.map((id) => byId.get(id))
  if (all.length === 0 || all.some((u) => !u || u.customRole?.isExternal)) return null
  const who = all as typeof users
  const alone = isPrivate && new Set(readers).size === 1

  const projects: Prisma.ProjectWhereInput[] = [{ isActive: true }]
  const tasks: Prisma.TaskWhereInput[] = [{ isActive: true, project: { isActive: true } }]
  const tickets: Prisma.TicketWhereInput[] = [{ project: { isActive: true } }]
  const people: Prisma.UserWhereInput[] = [{ isActive: true, ...excludeHiddenUsersWhere() }]
  let payments = alone && orgHasFeature(organizationId, 'payments')
  for (const user of who) {
    const may = resolveCapabilities(user.role, user.customRole)
    if (!may.has('projects.view_all')) projects.push(member(user.id))
    // As app/api/tasks: an employee sees the tasks of their own projects only.
    if (user.role === 'EMPLOYEE') tasks.push({ project: member(user.id) })
    // As app/api/tickets: who raised it, who helps, or whoever manages tickets.
    if (!may.has('tickets.manage')) tickets.push({ OR: [{ raisedById: user.id }, { helperId: user.id }] })
    // As app/api/users: without "view all members", only oneself and teammates.
    if (!may.has('members.view')) people.push({ OR: [{ id: user.id }, { projects: { some: { project: member(user.id) } } }] })
    payments = payments && isAdminRole(user.role)
  }
  const [first] = who
  return {
    asker: { id: first!.id, name: first!.name },
    projects: { AND: projects },
    tasks: { AND: tasks },
    tickets: { AND: tickets },
    people: { AND: people },
    payments,
    alone,
  }
}
