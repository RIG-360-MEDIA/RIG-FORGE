import type { Prisma } from '@prisma/client'

import { prisma } from '@/lib/db'
import type { MessageResponse } from '@/lib/types'

export type ThreadType = 'task' | 'project'

function isUniqueViolation(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2002'
}

/**
 * Find-or-create a task's thread. The org-scope extension adds organizationId
 * to the upsert's where, so Prisma cannot use a native ON CONFLICT upsert and
 * falls back to read-then-insert: concurrent first posts race into P2002.
 * The loser simply re-reads the row the winner created.
 */
export async function ensureTaskThread(taskId: string): Promise<{ id: string }> {
  try {
    return await prisma.taskThread.upsert({
      where: { taskId },
      create: { taskId },
      update: {},
      select: { id: true },
    })
  } catch (e) {
    if (!isUniqueViolation(e)) throw e
    const existing = await prisma.taskThread.findUnique({ where: { taskId }, select: { id: true } })
    if (!existing) throw e
    return existing
  }
}

/** Find-or-create a project's thread; same P2002 race handling as above. */
export async function ensureProjectThread(projectId: string): Promise<{ id: string }> {
  try {
    return await prisma.projectThread.upsert({
      where: { projectId },
      create: { projectId },
      update: {},
      select: { id: true },
    })
  } catch (e) {
    if (!isUniqueViolation(e)) throw e
    const existing = await prisma.projectThread.findUnique({ where: { projectId }, select: { id: true } })
    if (!existing) throw e
    return existing
  }
}

/**
 * Validates the optional attachment fields of a thread message. fileUrl is
 * rendered as a link, so only our own relative paths ('/...') and http(s) URLs
 * are allowed — never javascript:, data: or protocol-relative ('//host') URLs.
 */
export function validateAttachment(
  fileUrl: unknown,
  fileName: unknown,
  fileType: unknown,
):
  | { error: string }
  | { fileUrl: string | null; fileName: string | null; fileType: string | null } {
  if (fileUrl !== undefined && fileUrl !== null && typeof fileUrl !== 'string') {
    return { error: 'fileUrl must be a string' }
  }
  if (fileName !== undefined && fileName !== null && typeof fileName !== 'string') {
    return { error: 'fileName must be a string' }
  }
  if (fileType !== undefined && fileType !== null && typeof fileType !== 'string') {
    return { error: 'fileType must be a string' }
  }
  const url = typeof fileUrl === 'string' && fileUrl.trim() ? fileUrl.trim() : null
  const name = typeof fileName === 'string' && fileName.trim() ? fileName.trim() : null
  const type = typeof fileType === 'string' ? fileType.trim() : null

  if (url !== null) {
    if (url.length > 2000) return { error: 'fileUrl must not exceed 2000 characters' }
    const isRelative = url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\')
    if (!isRelative && !/^https?:\/\//i.test(url)) {
      return { error: 'fileUrl must be a relative path or an http(s) URL' }
    }
  }
  if (name !== null && name.length > 255) return { error: 'fileName must not exceed 255 characters' }
  if (type !== null && type.length > 100) return { error: 'fileType must not exceed 100 characters' }

  return {
    fileUrl: url,
    fileName: name,
    fileType: url ? (type ?? 'link') : null,
  }
}

type ThreadMessageWithAuthor = Prisma.ThreadMessageGetPayload<{
  include: { author: { select: { name: true; avatarUrl: true; role: true } } }
}>

export function buildMessageResponse(
  message: ThreadMessageWithAuthor,
  threadType: ThreadType,
  threadId: string,
): MessageResponse {
  const diffMs = message.updatedAt.getTime() - message.createdAt.getTime()
  const edited = diffMs > 1000

  return {
    id: message.id,
    content: message.content,
    authorId: message.authorId,
    authorName: message.author.name,
    authorAvatar: message.author.avatarUrl,
    authorRole: message.author.role,
    threadType,
    threadId,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
    edited,
    visibility: (message.visibility as 'TEAM' | 'LEAD_ADMIN') ?? 'TEAM',
    fileUrl: message.fileUrl ?? null,
    fileName: message.fileName ?? null,
    fileType: message.fileType ?? null,
  }
}

export async function getThreadProjectId(
  threadType: ThreadType,
  entityId: string,
): Promise<string | null> {
  if (threadType === 'task') {
    const task = await prisma.task.findFirst({
      where: { id: entityId, isActive: true },
      select: { projectId: true },
    })
    return task?.projectId ?? null
  }

  const project = await prisma.project.findFirst({
    where: { id: entityId, isActive: true },
    select: { id: true },
  })
  return project?.id ?? null
}
