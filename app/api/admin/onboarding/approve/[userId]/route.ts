import { type NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { verifyToken, getTokenFromCookies } from '@/lib/auth'
import { tokenCan } from '@/lib/permissions'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { recordAdminAction } from '@/lib/audit/admin-audit'

export async function POST(request: NextRequest, { params }: { params: { userId: string } }): Promise<NextResponse> {
  try {
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Not authenticated', 401)
    const payload = verifyToken(token)
    if (!payload || !tokenCan(payload, 'onboarding.approve')) return errorResponse('Admin access required', 403)

    const { userId } = params
    const targetUser = await prisma.user.findUnique({ where: { id: userId } })
    if (!targetUser) return errorResponse('User not found', 404)
    if (!targetUser.isOnboarding) return errorResponse('User is already approved', 400)

    let body: unknown
    try { body = await request.json() } catch { body = {} }
    const { projectIds } = (body as Record<string, unknown>)
    // Only this company's active projects. The ids came straight from the body,
    // so any project id (another company's included) became a membership.
    const asked = Array.isArray(projectIds) ? projectIds.filter((p): p is string => typeof p === 'string').slice(0, 200) : []
    const ids: string[] = asked.length
      ? (await prisma.project.findMany({ where: { id: { in: asked }, isActive: true }, select: { id: true } })).map((p) => p.id)
      : []

    // Atomic flip — only the first concurrent admin succeeds.
    // updateMany with the isOnboarding predicate makes this a single
    // conditional UPDATE at the DB layer; the loser sees count === 0.
    const flip = await prisma.user.updateMany({
      where: { id: userId, isOnboarding: true },
      data: { isOnboarding: false },
    })
    if (flip.count === 0) return errorResponse('User is already approved', 400)

    if (ids.length > 0) {
      await prisma.projectMember.createMany({
        data: ids.map((pid) => ({ userId, projectId: pid })),
        skipDuplicates: true,
      })
    }

    await prisma.notification.create({
      data: {
        userId,
        type: 'ONBOARDING_APPROVED',
        title: 'Account approved!',
        body: 'Your account has been approved. Welcome to FORGE!',
        linkTo: '/',
      },
    })

    await recordAdminAction({ actorId: payload.userId, action: 'onboarding.approve', targetType: 'user', targetId: userId, summary: `${targetUser.name} approved${ids.length ? `, added to ${ids.length} project${ids.length === 1 ? '' : 's'}` : ''}`, after: { projectIds: ids } })
    return successResponse({ success: true })
  } catch (error) {
    console.error('[POST /api/admin/onboarding/approve]', error)
    return errorResponse('Server error', 500)
  }
}
