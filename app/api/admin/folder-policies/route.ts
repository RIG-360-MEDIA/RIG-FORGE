import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isMissingTableError, jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { prisma } from '@/lib/db'
import { invalidateFolderPolicies } from '@/lib/nas/folder-access'
import { validatePolicyInput } from '@/lib/nas/folder-policy'
import { policyRoles } from '@/lib/admin/policy-roles'

// GET /api/admin/folder-policies — policies, the roles and people they can name.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  try {
    const [roles, users] = await Promise.all([
      policyRoles(),
      prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true, email: true, role: true }, orderBy: { name: 'asc' } }),
    ])
    let policies: unknown[] = []
    let tableMissing = false
    try {
      policies = await prisma.nasFolderPolicy.findMany({ orderBy: [{ server: 'asc' }, { pathPrefix: 'asc' }] })
    } catch (err) {
      if (!isMissingTableError(err)) throw err
      tableMissing = true
    }
    return successResponse({ policies, roles, users, tableMissing })
  } catch (error) {
    console.error('[GET /api/admin/folder-policies]', error)
    return errorResponse('Could not load folder policies', 500)
  }
}

// POST /api/admin/folder-policies — add a policy.
export async function POST(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  try {
    const roles = (await policyRoles()).map((r) => r.key)
    const v = validatePolicyInput(body, roles)
    if (!v.ok) return errorResponse(v.error, 400)
    const created = await prisma.$transaction(async (tx) => {
      const dup = await tx.nasFolderPolicy.findFirst({
        where: { server: v.value.server, pathPrefix: { equals: v.value.pathPrefix, mode: 'insensitive' } },
        select: { id: true },
      })
      if (dup) return null
      const row = await tx.nasFolderPolicy.create({ data: { ...v.value, createdBy: caller.userId, updatedBy: caller.userId } })
      await tx.nasFolderPolicyHistory.create({ data: { policyId: row.id, changedBy: caller.userId, change: { action: 'create', after: v.value } } })
      return row
    })
    if (!created) return errorResponse('A policy for this folder already exists; edit it instead.', 409)
    invalidateFolderPolicies()
    return successResponse(created, 201)
  } catch (error) {
    if (isMissingTableError(error)) return errorResponse('Folder policies are not set up yet (prisma/manual/2026-12-09-nas-folder-policy.sql).', 503)
    console.error('[POST /api/admin/folder-policies]', error)
    return errorResponse('Could not save the policy', 500)
  }
}
