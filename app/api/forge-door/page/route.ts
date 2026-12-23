import { type NextRequest } from 'next/server'

import { errorResponse } from '@/lib/api-helpers'
import { getTokenFromCookies } from '@/lib/auth'
import { verifyActiveToken } from '@/lib/authz'
import { pageResponse } from '@/lib/rag/forge-door/pages'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'
import { getOrgId } from '@/lib/tenant-context'

export const dynamic = 'force-dynamic'

// GET /api/forge-door/page?origin=law&piece=41&page=12 : the picture of the page
// behind a source of the new chat engine, for people of the firm only. The firm
// is the one of the session; the engine checks that this person may see the page.
export async function GET(request: NextRequest): Promise<Response> {
  const token = getTokenFromCookies(request)
  if (!token) return errorResponse('Authentication required', 401)
  const claims = await verifyActiveToken(token)
  if (!claims) return errorResponse('Invalid or expired session', 401)
  if (claims.isExternal) return errorResponse('Not available for this account', 403)
  const limited = await rateLimitResponse(claims.userId, 'nas-file')
  if (limited) return limited
  return pageResponse(new URL(request.url).searchParams, { organizationId: getOrgId(), userId: claims.userId })
}
