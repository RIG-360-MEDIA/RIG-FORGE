import { type NextRequest, NextResponse } from 'next/server'

import { prisma } from '@/lib/db'
import { authenticateCapable, type CapableCaller } from '@/lib/authz'
import { successResponse, errorResponse, isJsonObject } from '@/lib/api-helpers'
import { areValidCapabilities, can } from '@/lib/permissions'
import { isAdminRole } from '@/lib/roles'
import { recordAdminAction } from '@/lib/audit/admin-audit'

/** Admins with "Add & remove members" manage roles; a restricted admin without it cannot. */
async function roleManager(request: NextRequest): Promise<CapableCaller | NextResponse> {
  const payload = await authenticateCapable(request)
  if (!payload) return errorResponse('Authentication required', 401)
  if (!isAdminRole(payload.role) || !can(payload.capabilities, 'members.manage')) return errorResponse('Admin access required', 403)
  return payload
}

/**
 * PATCH /api/admin/roles/[id] — edit a custom role. Admins & super-admins.
 * Body: { name?, baseRole?, permissions? }
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  try {
    const payload = await roleManager(request)
    if (payload instanceof NextResponse) return payload

    // findFirst, not findUnique — findUnique is left unscoped by the org-scope
    // extension, which would let an admin edit another tenant's role by id.
    const existing = await prisma.customRole.findFirst({ where: { id: params.id } })
    if (!existing) return errorResponse('Role not found', 404)
    if (payload.role !== 'SUPER_ADMIN') {
      // An admin role (or the role you hold yourself) is a Super Admin's to change:
      // otherwise an admin could raise a role's base to ADMIN and promote every
      // employee holding it, or widen their own permissions.
      if (existing.baseRole === 'ADMIN') return errorResponse('Only a Super Admin can change an admin role', 403)
      const self = await prisma.user.findUnique({ where: { id: payload.userId }, select: { customRoleId: true } })
      if (self?.customRoleId === existing.id) return errorResponse('You cannot change your own role', 403)
    }

    let body: unknown
    try { body = await request.json() } catch { return errorResponse('Invalid JSON', 400) }
    if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
    const { name, baseRole, permissions, isExternal } = body as Record<string, unknown>

    const data: { name?: string; baseRole?: 'ADMIN' | 'EMPLOYEE'; permissions?: string[]; isExternal?: boolean } = {}
    if (isExternal !== undefined) data.isExternal = isExternal === true

    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length < 2)
        return errorResponse('Role name must be at least 2 chars', 400)
      if (name.trim().length > 60) return errorResponse('Role names must be 60 characters or fewer', 400)
      const trimmed = name.trim()
      const clash = await prisma.customRole.findFirst({ where: { name: trimmed, id: { not: params.id } } })
      if (clash) return errorResponse('A role with that name already exists', 409)
      data.name = trimmed
    }
    if (baseRole !== undefined) data.baseRole = baseRole === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE'
    if (data.baseRole === 'ADMIN' && payload.role !== 'SUPER_ADMIN') return errorResponse('Only a Super Admin can make a role an admin role', 403)
    if (permissions !== undefined) {
      if (!areValidCapabilities(permissions))
        return errorResponse('permissions must be an array of valid capability keys', 400)
      if (payload.role !== 'SUPER_ADMIN' && permissions.some((k) => !can(payload.capabilities, k)))
        return errorResponse('You cannot grant a permission you do not have', 403)
      data.permissions = permissions
    }

    const updated = await prisma.customRole.update({
      where: { id: params.id },
      data,
      select: { id: true, name: true, baseRole: true, permissions: true, isExternal: true },
    })

    // If baseRole changed, keep assigned users' coarse enum role in sync so legacy gates match.
    if (data.baseRole) {
      await prisma.user.updateMany({
        where: { customRoleId: params.id },
        data: { role: data.baseRole },
      })
    }

    await recordAdminAction({ actorId: payload.userId, action: 'role.update', targetType: 'role', targetId: params.id, summary: `Role "${updated.name}" changed`, before: { name: existing.name, baseRole: existing.baseRole, permissions: existing.permissions, isExternal: existing.isExternal }, after: { name: updated.name, baseRole: updated.baseRole, permissions: updated.permissions, isExternal: updated.isExternal } })
    return successResponse(updated)
  } catch (error) {
    console.error('[PATCH /api/admin/roles/[id]]', error)
    return errorResponse('Server error', 500)
  }
}

/**
 * DELETE /api/admin/roles/[id] — delete a custom role. Admins & super-admins.
 * Unassigns it from any users first (their coarse enum role is preserved).
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  try {
    const payload = await roleManager(request)
    if (payload instanceof NextResponse) return payload

    // findFirst so the lookup is org-scoped — see the note in PATCH above.
    const existing = await prisma.customRole.findFirst({ where: { id: params.id } })
    if (!existing) return errorResponse('Role not found', 404)
    // Deleting a restricted admin role turns its holders into full admins.
    if (existing.baseRole === 'ADMIN' && payload.role !== 'SUPER_ADMIN') return errorResponse('Only a Super Admin can delete an admin role', 403)

    await prisma.user.updateMany({ where: { customRoleId: params.id }, data: { customRoleId: null } })
    await prisma.customRole.delete({ where: { id: params.id } })
    await recordAdminAction({ actorId: payload.userId, action: 'role.delete', targetType: 'role', targetId: params.id, summary: `Role "${existing.name}" deleted; its members lost it`, before: { name: existing.name, baseRole: existing.baseRole, permissions: existing.permissions } })

    return successResponse({ id: params.id })
  } catch (error) {
    console.error('[DELETE /api/admin/roles/[id]]', error)
    return errorResponse('Server error', 500)
  }
}
