import { type NextRequest } from 'next/server'

import { getTokenFromCookies } from '@/lib/auth'
import { verifyActiveToken } from '@/lib/authz'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isNasEnabled, nasList } from '@/lib/nas/client'
import { isSafeNasPath } from '@/lib/nas/path'

// GET /api/nas/list?server=WD&path=/ — browse a NAS folder (Trijya only).
export async function GET(request: NextRequest) {
  const token = getTokenFromCookies(request)
  if (!token) return errorResponse('Authentication required', 401)
  if (!await verifyActiveToken(token)) return errorResponse('Invalid or expired session', 401)
  if (!isNasEnabled()) return errorResponse('NAS is not available', 403)

  const { searchParams } = new URL(request.url)
  const server = searchParams.get('server')
  const path = searchParams.get('path') || '/'
  if (!server) return errorResponse('server is required', 400)
  if (!isSafeNasPath(path)) return errorResponse('That path is not allowed', 400)
  try {
    const data = await nasList(server, path)
    return successResponse(data)
  } catch (e) {
    console.error('[GET /api/nas/list]', e)
    return errorResponse('The NAS did not answer. Try again in a moment.', 502)
  }
}
