import { type NextRequest } from 'next/server'

import { prisma } from '@/lib/db'
import { NotificationType } from '@prisma/client'
import { getTokenFromCookies, verifyToken } from '@/lib/auth'
import { tokenCan } from '@/lib/permissions'
import { successResponse, errorResponse, isJsonObject } from '@/lib/api-helpers'

// ─── POST /api/notifications/admin-send ──────────────────────────────────────
// Admin-only. Sends a notification to one user (targetUserId) or all users (targetUserId = "ALL").
//
// Body: { targetUserId: string; title: string; body: string; type?: string; linkTo?: string }

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)

    const payload = verifyToken(token)
    if (!payload) return errorResponse('Invalid or expired token', 401)
    if (!tokenCan(payload, 'notifications.send')) return errorResponse('Admin access required', 403)

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return errorResponse('Invalid JSON body', 400)
    }

    if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
    const {
      targetUserId,
      title,
      body: notifBody,
      type: typeRaw = 'ADMIN_MESSAGE',
      linkTo = null,
    } = body as {
      targetUserId?: string
      title?: string
      body?: string
      type?: string
      linkTo?: string | null
    }

    // Only the two kinds an admin writes by hand. Any other type would let a
    // message pose as a system one (a welcome, a ticket update).
    if (typeRaw !== 'ADMIN_MESSAGE' && typeRaw !== 'PROJECT_ANNOUNCEMENT') {
      return errorResponse('type must be ADMIN_MESSAGE or PROJECT_ANNOUNCEMENT', 400)
    }
    const type: NotificationType = typeRaw as NotificationType

    if (!targetUserId || typeof targetUserId !== 'string') return errorResponse('targetUserId is required', 400)
    if (typeof title !== 'string' || !title.trim()) return errorResponse('title is required', 400)
    if (typeof notifBody !== 'string' || !notifBody.trim()) return errorResponse('body is required', 400)
    if (title.trim().length > 200) return errorResponse('title must be 200 characters or fewer', 400)
    if (notifBody.trim().length > 5000) return errorResponse('body must be 5000 characters or fewer', 400)
    // The link opens with router.push, so it must stay inside the app: a path
    // starting with one "/" (not "//host" or a "javascript:" URL).
    if (linkTo !== null && linkTo !== undefined && linkTo !== '') {
      if (typeof linkTo !== 'string' || linkTo.length > 500 || !/^\/(?![/\\])[^\s\\]*$/.test(linkTo)) {
        return errorResponse('linkTo must be a path inside the app, such as /dashboard/projects', 400)
      }
    }

    if (targetUserId === 'ALL') {
      // Send to every active, non-onboarding user
      const users = await prisma.user.findMany({
        where: { isOnboarding: false, isActive: true },
        select: { id: true },
      })

      if (users.length === 0) return successResponse({ sent: 0 })

      await prisma.notification.createMany({
        data: users.map((u) => ({
          userId: u.id,
          type,
          title: title.trim(),
          body: notifBody.trim(),
          read: false,
          linkTo,
        })),
      })

      return successResponse({ sent: users.length })
    }

    // Single user — support lookup by ID or email
    const isEmail = targetUserId.includes('@')
    const targetUser = await prisma.user.findFirst({
      where: isEmail ? { email: targetUserId } : { id: targetUserId },
      select: { id: true },
    })
    if (!targetUser) return errorResponse('Target user not found', 404)

    await prisma.notification.create({
      data: {
        userId: targetUser.id,
        type,
        title: title.trim(),
        body: notifBody.trim(),
        read: false,
        linkTo,
      },
    })

    return successResponse({ sent: 1 })
  } catch (err) {
    console.error('[POST /api/notifications/admin-send]', err)
    return errorResponse('An unexpected error occurred', 500)
  }
}
