import { type NextRequest } from 'next/server'
import type { Prisma, Priority, TaskStatus } from '@prisma/client'

import { prisma } from '@/lib/db'
import { getTokenFromCookies, verifyToken } from '@/lib/auth'
import { tokenCan } from '@/lib/permissions'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isMemberOfProject, canBeAssigned } from '@/lib/projects'
import { buildTaskSummary, parseTaskCategory, parseTaskPoints, priorityForPoints, TASK_SUMMARY_INCLUDE, VALID_TASK_POINTS, MAX_TASK_TEXT_LENGTH } from '@/lib/tasks'
import { notifyTasksAssigned } from '@/lib/task-notify'
import { parseCheckerId, sameDoerAndChecker } from '@/lib/task-checker'
import { BUSY_MESSAGE, isBusyError } from '@/lib/task-categories'
import type { PaginatedResponse, TaskSummary } from '@/lib/types'

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 50
// A project's own list is read whole: a project made from a template can hold
// well over 50 tasks, and the Tasks tab groups them by category on the client.
const MAX_PROJECT_LIMIT = 500

const VALID_TASK_STATUSES: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'DONE']
const VALID_PRIORITIES: Priority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']

function parseLimit(raw: string | null, max: number): number {
  const n = parseInt(raw ?? String(DEFAULT_LIMIT), 10)
  if (Number.isNaN(n)) return DEFAULT_LIMIT
  return Math.min(Math.max(1, n), max)
}

export async function GET(request: NextRequest) {
  try {
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)

    const payload = verifyToken(token)
    if (!payload) return errorResponse('Invalid or expired token', 401)

    const { searchParams } = request.nextUrl
    const projectId = searchParams.get('projectId') ?? undefined
    const assigneeId = searchParams.get('assigneeId') ?? undefined
    const statusParam = searchParams.get('status') ?? undefined
    const priorityParam = searchParams.get('priority') ?? undefined
    const rawCursor = searchParams.get('cursor')
    const cursor = rawCursor && /^[A-Za-z0-9_-]{1,64}$/.test(rawCursor) ? rawCursor : undefined
    const limit = parseLimit(searchParams.get('limit'), projectId ? MAX_PROJECT_LIMIT : MAX_LIMIT)

    if (payload.role === 'EMPLOYEE' && !projectId) {
      return errorResponse('projectId is required', 400)
    }
    if (payload.role === 'EMPLOYEE' && projectId) {
      const allowed = await isMemberOfProject(payload.userId, projectId)
      if (!allowed) return errorResponse('You do not have access to this project', 403)
    }

    if (statusParam && !VALID_TASK_STATUSES.includes(statusParam as TaskStatus)) {
      return errorResponse(`status must be one of: ${VALID_TASK_STATUSES.join(', ')}`, 400)
    }
    if (priorityParam && !VALID_PRIORITIES.includes(priorityParam as Priority)) {
      return errorResponse(`priority must be one of: ${VALID_PRIORITIES.join(', ')}`, 400)
    }

    const where: Prisma.TaskWhereInput = {
      isActive: true,
      // Tasks of an archived project must not surface in any list.
      project: { isActive: true },
      ...(projectId ? { projectId } : {}),
      ...(assigneeId ? { assigneeId } : {}),
      ...(statusParam ? { status: statusParam as TaskStatus } : {}),
      ...(priorityParam ? { priority: priorityParam as Priority } : {}),
    }

    const total = await prisma.task.count({ where })
    const raw = await prisma.task.findMany({
      where,
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: TASK_SUMMARY_INCLUDE,
    })

    const hasNext = raw.length > limit
    const page = hasNext ? raw.slice(0, limit) : raw
    const nextCursor = hasNext ? (page[page.length - 1]?.id ?? null) : null
    const items: TaskSummary[] = page.map((t) => buildTaskSummary(t))

    const response: PaginatedResponse<TaskSummary> = { items, nextCursor, total }
    return successResponse(response)
  } catch (error) {
    console.error('[GET /api/tasks]', error)
    return errorResponse('An unexpected error occurred', 500)
  }
}

export async function POST(request: NextRequest) {
  try {
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)

    const payload = verifyToken(token)
    if (!payload) return errorResponse('Invalid or expired token', 401)

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return errorResponse('Invalid JSON body', 400)
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return errorResponse('Request body must be a JSON object', 400)
    }

    const data = body as Record<string, unknown>
    const titleRaw = data.title
    if (typeof titleRaw !== 'string' || titleRaw.trim().length === 0) {
      return errorResponse('title is required', 400)
    }
    const title = titleRaw.trim()
    if (title.length > 200) return errorResponse('title must be 200 characters or fewer', 400)

    if (typeof data.description === 'string' && data.description.length > MAX_TASK_TEXT_LENGTH) {
      return errorResponse(`description must be ${MAX_TASK_TEXT_LENGTH} characters or fewer`, 400)
    }
    if (typeof data.expectedOutput === 'string' && data.expectedOutput.length > MAX_TASK_TEXT_LENGTH) {
      return errorResponse(`expectedOutput must be ${MAX_TASK_TEXT_LENGTH} characters or fewer`, 400)
    }

    const projectId = typeof data.projectId === 'string' ? data.projectId : ''
    if (!projectId) return errorResponse('projectId is required', 400)

    const project = await prisma.project.findFirst({
      where: { id: projectId, isActive: true },
      select: { id: true, leadId: true },
    })
    if (!project) return errorResponse('Project not found', 400)

    // Anyone ON the project may raise a task in it — the team needs to be able
    // to send work and questions to each other, and to admins, not only receive
    // it downwards from a lead. Editing and deleting a task stay restricted to
    // admins and the project lead.
    //
    // External (client/supplier) users are excluded: they are project members
    // too, and must not be able to create work items.
    const isAdmin = tokenCan(payload, 'tasks.manage')
    const isLead  = project.leadId === payload.userId
    const isMember = !payload.isExternal && (await isMemberOfProject(payload.userId, projectId))
    if (!isAdmin && !isLead && !isMember) {
      return errorResponse('Only admins, the project lead, or a member of this project can create tasks', 403)
    }

    let status: TaskStatus = 'TODO'
    if (typeof data.status === 'string') {
      if (!VALID_TASK_STATUSES.includes(data.status as TaskStatus)) {
        return errorResponse(`status must be one of: ${VALID_TASK_STATUSES.join(', ')}`, 400)
      }
      status = data.status as TaskStatus
    }

    let priority: Priority = 'MEDIUM'
    if (typeof data.priority === 'string') {
      if (!VALID_PRIORITIES.includes(data.priority as Priority)) {
        return errorResponse(`priority must be one of: ${VALID_PRIORITIES.join(', ')}`, 400)
      }
      priority = data.priority as Priority
    }

    const points = parseTaskPoints(data.points)
    if (points === 'invalid') {
      return errorResponse(`points must be one of: ${VALID_TASK_POINTS.join(', ')}`, 400)
    }
    // A payment-related task is raised to at least HIGH automatically.
    priority = priorityForPoints(points ?? null, priority)

    let assigneeId: string | null = null
    if (typeof data.assigneeId === 'string') {
      if (!(await canBeAssigned(data.assigneeId, projectId))) {
        return errorResponse('assignee must be an active member of the project', 400)
      }
      assigneeId = data.assigneeId
    }

    // The checker: a second person, same membership rule, never the assignee.
    const checkerId = parseCheckerId(data.checkerId)
    if (checkerId === 'invalid') return errorResponse('checkerId must be a user ID or null', 400)
    if (checkerId) {
      if (!(await canBeAssigned(checkerId, projectId))) {
        return errorResponse('checker must be an active member of the project', 400)
      }
      if (sameDoerAndChecker(assigneeId, checkerId)) {
        return errorResponse('The checker must be someone other than the person doing the task', 400)
      }
    }

    const categoryId = await parseTaskCategory(data.categoryId)
    if (categoryId === 'invalid') return errorResponse('categoryId is not an active task category', 400)

    let dueDate: Date | null = null
    if (typeof data.dueDate === 'string' && data.dueDate.length > 0) {
      const parsed = new Date(data.dueDate)
      if (Number.isNaN(parsed.getTime())) return errorResponse('dueDate is not a valid date', 400)
      dueDate = parsed
    }

    let startDate: Date | null = null
    if (typeof data.startDate === 'string' && data.startDate.length > 0) {
      const parsed = new Date(data.startDate)
      if (Number.isNaN(parsed.getTime())) return errorResponse('startDate is not a valid date', 400)
      startDate = parsed
    }

    // Ordering is enforced here, not in the DB — Postgres has no CHECK for it
    // and Prisma can't express one. Both routes that write these fields must
    // repeat this (see PATCH in ./[id]/route.ts).
    if (startDate && dueDate && startDate > dueDate) {
      return errorResponse('startDate must be on or before dueDate', 400)
    }

    const completedAt = status === 'DONE' ? new Date() : null

    // A plain create: an interactive transaction for one row only held a
    // pooled connection longer, and under load it could not start in time (500).
    const created = await prisma.task.create({
        data: {
          title,
          description: typeof data.description === 'string' ? data.description : null,
          // Optional. Trim to null so a blank or whitespace-only box is stored
          // as "no expected output", matching how PATCH already treats it.
          expectedOutput:
            typeof data.expectedOutput === 'string' ? data.expectedOutput.trim() || null : null,
          status,
          priority,
          points: points ?? null,
          projectId,
          assigneeId,
          checkerId: checkerId ?? null,
          startDate,
          dueDate,
          completedAt,
          categoryId: categoryId ?? null,
        },
      })

    const full = await prisma.task.findUniqueOrThrow({
      where: { id: created.id },
      include: TASK_SUMMARY_INCLUDE,
    })

    const told = [
      ...(full.assigneeId ? [{ title: full.title, projectId: full.projectId, projectName: full.project.name, assigneeId: full.assigneeId }] : []),
      ...(full.checkerId ? [{ title: full.title, projectId: full.projectId, projectName: full.project.name, assigneeId: full.checkerId, as: 'checker' as const }] : []),
    ]
    if (told.length > 0) await notifyTasksAssigned(told, { userId: payload.userId })

    return successResponse(buildTaskSummary(full), 201)
  } catch (error) {
    console.error('[POST /api/tasks]', error)
    if (isBusyError(error)) return errorResponse(BUSY_MESSAGE, 503)
    return errorResponse('An unexpected error occurred', 500)
  }
}
