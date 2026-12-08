import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isMissingTableError, jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { policyRoles } from '@/lib/admin/policy-roles'
import { prisma } from '@/lib/db'
import { invalidateFolderPolicies } from '@/lib/nas/folder-access'
import { validatePolicyInput } from '@/lib/nas/folder-policy'

interface Ctx { params: { id: string } }

// PATCH /api/admin/folder-policies/:id  { version, ...fields } — edit; stale version -> 409.
export async function PATCH(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const version = Number(body.version)
  if (!Number.isInteger(version)) return errorResponse('version is required', 400)
  try {
    const v = validatePolicyInput(body, (await policyRoles()).map((r) => r.key))
    if (!v.ok) return errorResponse(v.error, 400)
    const result = await prisma.$transaction(async (tx) => {
      const before = await tx.nasFolderPolicy.findFirst({ where: { id: params.id } })
      if (!before) return 'missing' as const
      // Optimistic lock: only the version the admin edited may be replaced.
      const n = await tx.nasFolderPolicy.updateMany({
        where: { id: params.id, version },
        data: { ...v.value, updatedBy: caller.userId, version: { increment: 1 } },
      })
      if (n.count === 0) return 'stale' as const
      await tx.nasFolderPolicyHistory.create({
        data: { policyId: params.id, changedBy: caller.userId, change: { action: 'edit', before: JSON.parse(JSON.stringify(before)), after: v.value } },
      })
      return tx.nasFolderPolicy.findFirst({ where: { id: params.id } })
    })
    if (result === 'missing') return errorResponse('Policy not found', 404)
    if (result === 'stale') return errorResponse('Someone else changed this policy. Reload and try again.', 409)
    invalidateFolderPolicies()
    return successResponse(result)
  } catch (error) {
    if (isMissingTableError(error)) return errorResponse('Folder policies are not set up yet.', 503)
    if ((error as { code?: string })?.code === 'P2002') return errorResponse('A policy for this folder already exists.', 409)
    console.error('[PATCH /api/admin/folder-policies/:id]', error)
    return errorResponse('Could not save the policy', 500)
  }
}

// DELETE /api/admin/folder-policies/:id?version=n — remove; the folder becomes company-wide again.
export async function DELETE(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const version = Number(new URL(request.url).searchParams.get('version'))
  if (!Number.isInteger(version)) return errorResponse('version is required', 400)
  try {
    const result = await prisma.$transaction(async (tx) => {
      const before = await tx.nasFolderPolicy.findFirst({ where: { id: params.id } })
      if (!before) return 'missing' as const
      const n = await tx.nasFolderPolicy.deleteMany({ where: { id: params.id, version } })
      if (n.count === 0) return 'stale' as const
      await tx.nasFolderPolicyHistory.create({
        data: { policyId: params.id, changedBy: caller.userId, change: { action: 'delete', before: JSON.parse(JSON.stringify(before)) } },
      })
      return 'ok' as const
    })
    if (result === 'missing') return errorResponse('Policy not found', 404)
    if (result === 'stale') return errorResponse('Someone else changed this policy. Reload and try again.', 409)
    invalidateFolderPolicies()
    return successResponse({ deleted: params.id })
  } catch (error) {
    if (isMissingTableError(error)) return errorResponse('Folder policies are not set up yet.', 503)
    console.error('[DELETE /api/admin/folder-policies/:id]', error)
    return errorResponse('Could not remove the policy', 500)
  }
}
