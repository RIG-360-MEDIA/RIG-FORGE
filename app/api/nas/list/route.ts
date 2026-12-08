import { type NextRequest } from 'next/server'

import { getTokenFromCookies } from '@/lib/auth'
import { verifyActiveToken } from '@/lib/authz'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isNasEnabled, nasList } from '@/lib/nas/client'
import { isSafeNasPath } from '@/lib/nas/path'
import { FOLDER_DENIED_MESSAGE, folderAccessOrError, joinNasPath } from '@/lib/nas/folder-access'

// GET /api/nas/list?server=WD&path=/ — browse a NAS folder (Trijya only).
export async function GET(request: NextRequest) {
  const token = getTokenFromCookies(request)
  if (!token) return errorResponse('Authentication required', 401)
  const claims = await verifyActiveToken(token)
  if (!claims) return errorResponse('Invalid or expired session', 401)
  if (!isNasEnabled()) return errorResponse('NAS is not available', 403)

  const { searchParams } = new URL(request.url)
  const server = searchParams.get('server')
  const path = searchParams.get('path') || '/'
  if (!server) return errorResponse('server is required', 400)
  if (!isSafeNasPath(path)) return errorResponse('That path is not allowed', 400)
  // Gap A4: folder access policies.
  const access = await folderAccessOrError(claims.userId)
  if (access instanceof Response) return access
  if (!access.canRead(server, path)) return errorResponse(FOLDER_DENIED_MESSAGE, 403)
  try {
    const data = await nasList(server, path)
    return successResponse({ ...data, items: access.filter(data.items, () => server, (i) => joinNasPath(data.path || path, i.name)) })
  } catch (e) {
    console.error('[GET /api/nas/list]', e)
    return errorResponse('The NAS did not answer. Try again in a moment.', 502)
  }
}
