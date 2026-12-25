/** Fixed questions 1 (projects) and 2 (one project). */
import type { Prisma } from '@prisma/client'

import { prisma } from '@/lib/db'

import type { Viewer } from './rights'
import { isFacts, scopeOf, type Asked } from './scope'
import { MOST_ROWS, nothing, type Facts } from './types'
import { clean, day, lower, many, projectLink } from './words'

export interface ProjectFilter {
  status?: 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'ARCHIVED'
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
}

export async function projects(viewer: Viewer, asked: Asked & ProjectFilter): Promise<Facts> {
  const scope = await scopeOf(viewer, asked, 'projects')
  if (isFacts(scope)) return scope
  const who = scope.person ?? (asked.mine ? viewer.asker : null)
  const where: Prisma.ProjectWhereInput = {
    AND: [viewer.projects, ...(who ? [{ members: { some: { userId: who.id } } }] : [])],
    ...(asked.status && { status: asked.status }),
    ...(asked.priority && { priority: asked.priority }),
  }
  const [total, found] = await Promise.all([
    prisma.project.count({ where }),
    prisma.project.findMany({ where, orderBy: { name: 'asc' }, take: MOST_ROWS, select: { id: true, name: true, status: true, deadline: true, lead: { select: { name: true } } } }),
  ])
  const kind = `${asked.status ? `${lower(asked.status)} ` : ''}${asked.priority ? `${lower(asked.priority)} priority ` : ''}`
  return {
    from: 'projects',
    total,
    title: `${many(total, `${kind}project`)}${who ? ` of ${who.name}` : ''}.`,
    rows: found.map((p) => ({
      text: `${clean(p.name)}: ${lower(p.status)}${p.lead ? `, lead ${clean(p.lead.name)}` : ''}${p.deadline ? `, deadline ${day(p.deadline)}` : ''}`,
      link: projectLink(p.id),
    })),
  }
}

export async function project(viewer: Viewer, asked: Asked, now: Date): Promise<Facts> {
  const scope = await scopeOf(viewer, asked, 'projects')
  if (isFacts(scope)) return scope
  if (!scope.project) return nothing('projects', 'Which project do you mean? I found no name of one that everyone here can see.')
  const p = await prisma.project.findFirst({
    where: { AND: [viewer.projects, { id: scope.project.id }] },
    select: {
      id: true, name: true, status: true, priority: true, deadline: true, siteLocation: true,
      lead: { select: { name: true } }, client: { select: { name: true } },
      members: { where: { user: { isActive: true } }, select: { user: { select: { name: true } } } },
    },
  })
  if (!p) return nothing('projects', 'This project is not open to everyone here.')
  const mine: Prisma.TaskWhereInput = { AND: [viewer.tasks, { projectId: p.id }] }
  const [all, done, late, tickets] = await Promise.all([
    prisma.task.count({ where: mine }),
    prisma.task.count({ where: { AND: [mine, { status: 'DONE' }] } }),
    prisma.task.count({ where: { AND: [mine, { status: { not: 'DONE' }, dueDate: { lt: now } }] } }),
    prisma.ticket.count({ where: { AND: [viewer.tickets, { projectId: p.id, status: { in: ['OPEN', 'ACCEPTED'] } }] } }),
  ])
  const link = projectLink(p.id)
  const lines = [
    `Status ${lower(p.status)}, priority ${lower(p.priority)}${p.deadline ? `, deadline ${day(p.deadline)}` : ''}`,
    ...(p.lead ? [`Lead ${clean(p.lead.name)}`] : []),
    ...(p.client ? [`Client ${clean(p.client.name)}`] : []),
    ...(p.siteLocation ? [`Site ${clean(p.siteLocation)}`] : []),
    `${many(p.members.length, 'member')}: ${clean(p.members.map((m) => m.user.name).sort().join(', '), 300)}`,
    `${many(all, 'task')}: ${done} done, ${all - done} open, ${late} of them late`,
    `${many(tickets, 'open ticket')}`,
  ]
  return { from: 'projects', total: 1, title: `${clean(p.name)}.`, rows: lines.map((text) => ({ text, link })) }
}
