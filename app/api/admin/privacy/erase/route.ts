import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { jsonBody, requireAdmin } from '@/lib/admin/require-admin'
import { prisma } from '@/lib/db'
import { eraseUserData } from '@/lib/privacy/retention'
import { recordAdminAction } from '@/lib/audit/admin-audit'

// POST /api/admin/privacy/erase  { userId, dryRun?: true, confirm?: userId }
// Gap A14, DPDP erasure (docs/runbooks/dpdp-erasure.md). A dry run (default)
// returns counts only; any admin may run it. The real erasure needs a SUPER
// ADMIN, dryRun: false and confirm equal to the userId, and cannot be undone.
export async function POST(request: NextRequest): Promise<NextResponse> {
  const caller = await requireAdmin(request)
  if (caller instanceof Response) return caller
  const body = await jsonBody(request)
  if (body instanceof Response) return body
  const userId = typeof body.userId === 'string' ? body.userId.trim() : ''
  if (!userId || userId.length > 100) return errorResponse('userId is required', 400)
  const dryRun = body.dryRun !== false
  if (!dryRun) {
    if (caller.role !== 'SUPER_ADMIN') return errorResponse('Only a Super Admin can erase data', 403)
    if (body.confirm !== userId) return errorResponse('Type the user id again in confirm to erase', 400)
  }
  try {
    // The person must belong to this company (auto-scoped lookup).
    const user = await prisma.user.findFirst({ where: { id: userId }, select: { id: true, name: true } })
    if (!user) return errorResponse('User not found in this company', 404)
    const counts = await eraseUserData(userId, { dryRun })
    // The erasure record (who, whom, what, when) goes to the server log; copy it
    // into the DPDP request register as the runbook says.
    console.info('[dpdp-erasure]', JSON.stringify({ by: caller.userId, at: new Date().toISOString(), ...counts }))
    // The person's id only, never their name: the record proves the erasure without keeping who they were.
    if (!dryRun) await recordAdminAction({ actorId: caller.userId, action: 'privacy.erase', targetType: 'person', targetId: userId, summary: `Personal data of user ${userId} erased (DPDP)`, after: counts as unknown as Record<string, unknown> })
    return successResponse({ user: { id: user.id, name: user.name }, ...counts })
  } catch (error) {
    console.error('[POST /api/admin/privacy/erase]', error)
    return errorResponse('Erasure failed; nothing was changed if this was a dry run', 500)
  }
}
