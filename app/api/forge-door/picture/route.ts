import { type NextRequest } from 'next/server'

import { errorResponse } from '@/lib/api-helpers'
import { getTokenFromCookies } from '@/lib/auth'
import { verifyActiveToken } from '@/lib/authz'
import { pictureResponse } from '@/lib/rag/forge-door/pages'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'
import { getOrgId } from '@/lib/tenant-context'

export const dynamic = 'force-dynamic'

// GET /api/forge-door/picture?picture=12 : the small picture of a photo, a
// drawing or a film the chat found, for people of the firm only. The engine
// checks the rights of its folder; the original stays on the office drive.
export async function GET(request: NextRequest): Promise<Response> {
  const token = getTokenFromCookies(request)
  if (!token) return errorResponse('Authentication required', 401)
  const claims = await verifyActiveToken(token)
  if (!claims) return errorResponse('Invalid or expired session', 401)
  if (claims.isExternal) return errorResponse('Not available for this account', 403)
  const limited = await rateLimitResponse(claims.userId, 'nas-file')
  if (limited) return limited
  return pictureResponse(new URL(request.url).searchParams, { organizationId: getOrgId(), userId: claims.userId })
}
