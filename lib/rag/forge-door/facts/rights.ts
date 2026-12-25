/**
 * What the people who will read an answer may see, taken from the database now,
 * not from a token. In a group only what every one of them may see.
 * The rules are those of the app's own routes (lib/permissions, lib/payments).
 */
import type { Prisma } from '@prisma/client'

import { prisma } from '@/lib/db'
import { orgHasFeature } from '@/lib/org-features'
import { resolveCapabilities } from '@/lib/permissions'
import { isAdminRole } from '@/lib/roles'

export interface Viewer {
  /** The one who asks: "my tasks". */
  asker: { id: string; name: string }
  projects: Prisma.ProjectWhereInput
  tasks: Prisma.TaskWhereInput
  tickets: Prisma.TicketWhereInput
  payments: boolean
  /** Only the one who asks will read the answer: their own calendar and mail may be read. */
  alone: boolean
}

const member = (userId: string): Prisma.ProjectWhereInput => ({ members: { some: { userId } } })

/** Null: somebody is unknown, switched off or a client account. Then nothing is given out. Call inside runWithOrg. */
export async function viewerFor(organizationId: string, readers: readonly string[]): Promise<Viewer | null> {
  const users = await prisma.user.findMany({
    where: { id: { in: [...readers] }, isActive: true },
    select: { id: true, name: true, role: true, customRole: { select: { permissions: true, isExternal: true } } },
  })
  const byId = new Map(users.map((u) => [u.id, u]))
  const all = readers.map((id) => byId.get(id))
  if (all.length === 0 || all.some((u) => !u || u.customRole?.isExternal)) return null
  const people = all as typeof users

  const projects: Prisma.ProjectWhereInput[] = [{ isActive: true }]
  const tasks: Prisma.TaskWhereInput[] = [{ isActive: true, project: { isActive: true } }]
  const tickets: Prisma.TicketWhereInput[] = [{ project: { isActive: true } }]
  let payments = orgHasFeature(organizationId, 'payments')
  for (const user of people) {
    const may = resolveCapabilities(user.role, user.customRole)
    if (!may.has('projects.view_all')) projects.push(member(user.id))
    if (!may.has('tasks.manage')) tasks.push({ OR: [{ assigneeId: user.id }, { checkerId: user.id }, { project: member(user.id) }] })
    if (!may.has('tickets.manage')) tickets.push({ OR: [{ raisedById: user.id }, { helperId: user.id }, { project: member(user.id) }] })
    payments = payments && isAdminRole(user.role)
  }
  const [first] = people
  return {
    asker: { id: first!.id, name: first!.name },
    projects: { AND: projects },
    tasks: { AND: tasks },
    tickets: { AND: tickets },
    payments,
    alone: new Set(readers).size === 1,
  }
}
