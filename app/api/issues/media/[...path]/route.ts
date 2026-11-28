import { type NextRequest, NextResponse } from 'next/server'

import { getTokenFromCookies, verifyToken } from '@/lib/auth'
import { errorResponse } from '@/lib/api-helpers'
import { signedDownloadUrl, r2Configured } from '@/lib/storage/r2'

// GET /api/issues/media/issues/<org>/<file>
//
// Authenticated proxy for private issue screenshots stored in R2. Any signed-in
// user may view them (issues are company-wide). Mirrors the chat-media proxy:
// verify the requester, then 302-redirect to a short-lived signed URL served by
// the rf-media Worker.
export async function GET(request: NextRequest, { params }: { params: { path: string[] } }) {
  const token = getTokenFromCookies(request)
  if (!token) return errorResponse('Authentication required', 401)
  const payload = verifyToken(token)
  if (!payload) return errorResponse('Invalid or expired session', 401)

  const segments = params.path || []
  if (segments[0] !== 'issues' || segments.length !== 3) return errorResponse('Not found', 404)
  // issues/<company>/<file>: only the company's own screenshots. The key's
  // company segment was not checked, so any signed-in user could open another
  // company's issue screenshots.
  if (segments[1] !== payload.organizationId) return errorResponse('Not found', 404)
  if (!/^[a-z0-9]+\.[a-z0-9]+$/i.test(segments[2])) return errorResponse('Not found', 404)

  if (!r2Configured()) return errorResponse('Storage not configured', 503)

  const url = signedDownloadUrl(segments.join('/'))
  if (!url) return errorResponse('Media not found', 404)

  const res = NextResponse.redirect(url, 302)
  res.headers.set('Cache-Control', 'private, max-age=3600')
  return res
}
