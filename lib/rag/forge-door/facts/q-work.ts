/** Fixed questions 3 (tasks) and 4 (tickets). */
import type { Prisma } from '@prisma/client'

import { prisma } from '@/lib/db'

import { PERIOD_WORDS, periodOf, type Period } from './period'
import type { Viewer } from './rights'
import { isFacts, scopeOf, type Asked, type Scope } from './scope'
import { MOST_ROWS, type Facts } from './types'
import { clean, day, lower, many, projectLink, ticketLink } from './words'

export interface TaskFilter {
  status?: 'TODO' | 'IN_PROGRESS' | 'DONE' | 'OPEN'
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
  late?: boolean
  due?: Period
  done?: Period
}

const where = (scope: Scope): string => scope.project ? ` in ${scope.project.name}` : ''
const of = (scope: Scope, asked: Asked, viewer: Viewer): string => {
  const who = scope.person ?? (asked.mine ? viewer.asker : null)
  return who ? ` of ${who.name}` : ''
}

export async function tasks(viewer: Viewer, asked: Asked & TaskFilter, now: Date): Promise<Facts> {
  const scope = await scopeOf(viewer, asked, 'tasks')
  if (isFacts(scope)) return scope
  const who = scope.person ?? (asked.mine ? viewer.asker : null)
  const and: Prisma.TaskWhereInput[] = [viewer.tasks]
  if (scope.project) and.push({ projectId: scope.project.id })
  if (who) and.push({ OR: [{ assigneeId: who.id }, { checkerId: who.id }] })
  if (asked.status) and.push({ status: asked.status === 'OPEN' ? { not: 'DONE' } : asked.status })
  if (asked.priority) and.push({ priority: asked.priority })
  if (asked.late) and.push({ status: { not: 'DONE' }, dueDate: { lt: now } })
  if (asked.due) and.push({ status: { not: 'DONE' }, dueDate: periodOf(asked.due, now) })
  if (asked.done) and.push({ status: 'DONE', completedAt: periodOf(asked.done, now) })
  const filter: Prisma.TaskWhereInput = { AND: and }
  const [total, found] = await Promise.all([
    prisma.task.count({ where: filter }),
    prisma.task.findMany({
      where: filter,
      orderBy: [{ dueDate: 'asc' }, { title: 'asc' }],
      take: MOST_ROWS,
      select: { title: true, status: true, dueDate: true, project: { select: { id: true, name: true } }, assignee: { select: { name: true } } },
    }),
  ])
  const kind = [
    asked.late ? 'late' : '',
    asked.status === 'OPEN' ? 'open' : asked.status ? lower(asked.status).replace('todo', 'not started') : '',
    asked.priority ? `${lower(asked.priority)} priority` : '',
  ].filter(Boolean).join(' ')
  const when = asked.due ? ` due ${PERIOD_WORDS[asked.due]}` : asked.done ? ` finished ${PERIOD_WORDS[asked.done]}` : ''
  return {
    from: 'tasks',
    total,
    title: `${many(total, `${kind ? `${kind} ` : ''}task`)}${of(scope, asked, viewer)}${where(scope)}${when}.`,
    rows: found.map((t) => ({
      text: `${clean(t.title)} (${clean(t.project.name)}): ${lower(t.status)}${t.assignee ? `, ${clean(t.assignee.name)}` : ', nobody assigned'}${t.dueDate ? `, due ${day(t.dueDate)}` : ''}`,
      link: projectLink(t.project.id),
    })),
  }
}

export interface TicketFilter { status?: 'OPEN' | 'ACCEPTED' | 'COMPLETED' | 'CANCELLED' | 'PENDING' }

export async function tickets(viewer: Viewer, asked: Asked & TicketFilter): Promise<Facts> {
  const scope = await scopeOf(viewer, asked, 'tickets')
  if (isFacts(scope)) return scope
  const who = scope.person ?? (asked.mine ? viewer.asker : null)
  const and: Prisma.TicketWhereInput[] = [viewer.tickets]
  if (scope.project) and.push({ projectId: scope.project.id })
  if (who) and.push({ OR: [{ raisedById: who.id }, { helperId: who.id }] })
  if (asked.status) and.push({ status: asked.status === 'PENDING' ? { in: ['OPEN', 'ACCEPTED'] } : asked.status })
  const filter: Prisma.TicketWhereInput = { AND: and }
  const [total, found] = await Promise.all([
    prisma.ticket.count({ where: filter }),
    prisma.ticket.findMany({
      where: filter,
      orderBy: [{ createdAt: 'desc' }],
      take: MOST_ROWS,
      select: { id: true, title: true, status: true, createdAt: true, project: { select: { name: true } }, raisedBy: { select: { name: true } } },
    }),
  ])
  const kind = asked.status === 'PENDING' ? 'open ' : asked.status ? `${lower(asked.status)} ` : ''
  return {
    from: 'tickets',
    total,
    title: `${many(total, `${kind}ticket`)}${of(scope, asked, viewer)}${where(scope)}.`,
    rows: found.map((t) => ({
      text: `${clean(t.title)} (${clean(t.project.name)}): ${lower(t.status)}, raised by ${clean(t.raisedBy.name)} on ${day(t.createdAt)}`,
      link: ticketLink(t.id),
    })),
  }
}
