/** Fixed question 5: who is in the firm or on a project. Names and status only, no addresses or numbers. */
import type { Prisma } from '@prisma/client'

import { prisma } from '@/lib/db'

import type { Viewer } from './rights'
import { isFacts, scopeOf, type Asked } from './scope'
import { MOST_ROWS, type Facts } from './types'
import { clean, many, PEOPLE_LINK, projectLink } from './words'

export interface PeopleFilter { working?: boolean }

export async function people(viewer: Viewer, asked: Asked & PeopleFilter): Promise<Facts> {
  const scope = await scopeOf(viewer, asked, 'people')
  if (isFacts(scope)) return scope
  const filter: Prisma.UserWhereInput = {
    isOnboarding: false,
    OR: [{ customRoleId: null }, { customRole: { isExternal: false } }],
    ...(asked.working !== undefined && { currentStatus: asked.working ? 'WORKING' : 'NOT_WORKING' }),
    ...(scope.project && { projects: { some: { projectId: scope.project.id } } }),
    ...(scope.person && { id: scope.person.id }),
  }
  const where: Prisma.UserWhereInput = { AND: [viewer.people, filter] }
  const [total, found] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({ where, orderBy: { name: 'asc' }, take: MOST_ROWS, select: { name: true, currentStatus: true, customRole: { select: { name: true } } } }),
  ])
  const link = scope.project ? projectLink(scope.project.id) : PEOPLE_LINK
  const state = asked.working === undefined ? '' : asked.working ? ' working now' : ' not working now'
  return {
    from: 'people',
    total,
    title: `${many(total, 'person', 'people')}${scope.project ? ` on ${scope.project.name}` : ''}${state}.`,
    rows: found.map((u) => ({
      text: `${clean(u.name)}${u.customRole ? `, ${clean(u.customRole.name)}` : ''}: ${u.currentStatus === 'WORKING' ? 'working' : 'not working'}`,
      link,
    })),
  }
}
