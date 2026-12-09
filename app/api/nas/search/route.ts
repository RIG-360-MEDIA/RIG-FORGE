import { type NextRequest } from 'next/server'

import { getTokenFromCookies } from '@/lib/auth'
import { verifyActiveToken } from '@/lib/authz'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isNasEnabled, nasSearch, type NasSort } from '@/lib/nas/client'
import { isSafeNasPath } from '@/lib/nas/path'
import { FOLDER_DENIED_MESSAGE, folderAccessOrError } from '@/lib/nas/folder-access'

// GET /api/nas/search?server=WD&q=plan — filename search on a NAS (Trijya only).
export async function GET(request: NextRequest) {
  const token = getTokenFromCookies(request)
  if (!token) return errorResponse('Authentication required', 401)
  const rlClaims = await verifyActiveToken(token)
  if (!rlClaims) return errorResponse('Invalid or expired session', 401)
  const limited = await rateLimitResponse(rlClaims.userId, 'rag-search')
  if (limited) return limited
  if (!isNasEnabled()) return errorResponse('NAS is not available', 403)

  const { searchParams } = new URL(request.url)
  const server = searchParams.get('server')
  const q = searchParams.get('q')
  const path = searchParams.get('path') || '/'
  const sortRaw = searchParams.get('sort') || 'relevance'
  const sort = (['relevance', 'latest', 'oldest', 'largest', 'name'] as const).includes(sortRaw as NasSort)
    ? (sortRaw as NasSort)
    : 'relevance'
  const since = Number(searchParams.get('since')) || undefined
  if (!server || !q) return errorResponse('server and q are required', 400)
  if (q.length > 500) return errorResponse('Search text must be 500 characters or fewer', 400)
  if (!isSafeNasPath(path)) return errorResponse('That path is not allowed', 400)
  // Gap A4: folder access policies.
  const access = await folderAccessOrError(rlClaims.userId)
  if (access instanceof Response) return access
  if (!access.canRead(server, path)) return errorResponse(FOLDER_DENIED_MESSAGE, 403)
  try {
    const data = await nasSearch(server, q, { path, sort, since })
    return successResponse({ ...data, results: access.filter(data.results, () => server, (h) => h.path) })
  } catch (e) {
    console.error('[GET /api/nas/search]', e)
    return errorResponse('The NAS did not answer. Try again in a moment.', 502)
  }
}
