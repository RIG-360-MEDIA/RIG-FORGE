import { type NextRequest, type NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { forEachActiveOrg, isCronAuthorized } from '@/lib/cron'
import { appDeps, tellOfChanges } from '@/lib/rag/forge-door/changed'

// POST /api/cron/forge-rules-changed: once a day. Tells people when a rule
// behind one of their answers has changed. Does nothing while FORGE_DOOR is off.
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isCronAuthorized(request)) return errorResponse('Unauthorized', 401)
  if (process.env.FORGE_DOOR?.trim() !== 'on') return successResponse({ skipped: 'FORGE_DOOR is off' })
  return successResponse(await forEachActiveOrg((org) => tellOfChanges(org.id, appDeps)))
}
