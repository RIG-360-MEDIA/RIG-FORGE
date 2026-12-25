import { type NextRequest } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { getTokenFromCookies } from '@/lib/auth'
import { verifyActiveToken } from '@/lib/authz'
import { openDoor } from '@/lib/rag/forge-door/client'
import { doorFor } from '@/lib/rag/forge-door/config'
import { readerFor } from '@/lib/rag/forge-door/readers'
import { getOrgId } from '@/lib/tenant-context'

export const dynamic = 'force-dynamic'

// GET /api/forge-door/states: each state's papers, last exam and known gaps, for people of the firm.
export async function GET(request: NextRequest): Promise<Response> {
  const token = getTokenFromCookies(request)
  if (!token) return errorResponse('Authentication required', 401)
  const claims = await verifyActiveToken(token)
  if (!claims) return errorResponse('Invalid or expired session', 401)
  if (claims.isExternal) return errorResponse('Not available for this account', 403)
  const access = doorFor(getOrgId())
  if (!access) return errorResponse('This page is not available for your organization', 404)
  const got = await openDoor(access).states([readerFor({ id: claims.userId })])
  if (got.kind !== 'states') return errorResponse('The office server did not answer. Try again in a moment.', 502)
  return successResponse(got.states)
}
