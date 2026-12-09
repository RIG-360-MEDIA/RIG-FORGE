import { type NextRequest, NextResponse } from 'next/server'

import { prisma } from '@/lib/db'
import { isAdminRole } from '@/lib/auth'
import { authenticateActive, authenticateCapable } from '@/lib/authz'
import { successResponse, errorResponse, isJsonObject } from '@/lib/api-helpers'
import { areValidCapabilities, can } from '@/lib/permissions'
import { recordAdminAction } from '@/lib/audit/admin-audit'

/**
 * GET /api/admin/roles — list this org's custom roles (any admin may view).
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const payload = await authenticateActive(request)
    if (!payload || !isAdminRole(payload.role)) return errorResponse('Admin access required', 403)

    const roles = await prisma.customRole.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        baseRole: true,
        permissions: true,
        isExternal: true,
        _count: { select: { users: true } },
      },
    })
    return successResponse(roles.map((r) => ({ ...r, userCount: r._count.users, _count: undefined })))
  } catch (error) {
    console.error('[GET /api/admin/roles]', error)
    return errorResponse('Server error', 500)
  }
}

/**
 * POST /api/admin/roles — create a custom role. Admins & super-admins.
 * Body: { name, baseRole?: 'ADMIN' | 'EMPLOYEE', permissions: string[] }
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const payload = await authenticateCapable(request)
    if (!payload) return errorResponse('Authentication required', 401)
    if (!isAdminRole(payload.role) || !can(payload.capabilities, 'members.manage')) return errorResponse('Admin access required', 403)

    let body: unknown
    try { body = await request.json() } catch { return errorResponse('Invalid JSON', 400) }
    if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
    const { name, baseRole, permissions, isExternal } = body as Record<string, unknown>

    if (!name || typeof name !== 'string' || name.trim().length < 2)
      return errorResponse('Role name is required (min 2 chars)', 400)
    if (name.trim().length > 60) return errorResponse('Role names must be 60 characters or fewer', 400)
    const base = baseRole === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE'
    // A role with an ADMIN base makes everyone given it an admin, so only a
    // SUPER_ADMIN may create one (the same rule as promoting a user).
    if (base === 'ADMIN' && payload.role !== 'SUPER_ADMIN') return errorResponse('Only a Super Admin can create an admin role', 403)
    if (!areValidCapabilities(permissions))
      return errorResponse('permissions must be an array of valid capability keys', 400)
    // Nobody may hand out a power they do not have themselves.
    if (payload.role !== 'SUPER_ADMIN' && (permissions as string[]).some((k) => !can(payload.capabilities, k)))
      return errorResponse('You cannot grant a permission you do not have', 403)

    const trimmed = name.trim()
    const existing = await prisma.customRole.findFirst({ where: { name: trimmed } })
    if (existing) return errorResponse('A role with that name already exists', 409)

    const role = await prisma.customRole.create({
      data: { name: trimmed, baseRole: base, permissions: permissions as string[], isExternal: isExternal === true },
      select: { id: true, name: true, baseRole: true, permissions: true, isExternal: true },
    })
    await recordAdminAction({ actorId: payload.userId, action: 'role.create', targetType: 'role', targetId: role.id, summary: `Role "${role.name}" created (base ${role.baseRole})`, after: { name: role.name, baseRole: role.baseRole, permissions: role.permissions, isExternal: role.isExternal } })
    return successResponse(role, 201)
  } catch (error) {
    console.error('[POST /api/admin/roles]', error)
    return errorResponse('Server error', 500)
  }
}
