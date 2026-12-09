import { type NextRequest } from 'next/server'

import { getTokenFromCookies, isAdminRole } from '@/lib/auth'
import { verifyActiveToken } from '@/lib/authz'
import { isIdentityDocument } from '@/lib/privacy/sensitive'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'
import { errorResponse } from '@/lib/api-helpers'
import { isNasEnabled, nasDownload } from '@/lib/nas/client'
import { isSafeNasPath } from '@/lib/nas/path'
import { FOLDER_DENIED_MESSAGE, folderAccessOrError } from '@/lib/nas/folder-access'

// GET /api/nas/download?server=WD&path=/foo/bar.pdf — stream a NAS file to the
// browser (Trijya only). Proxies the connector response without buffering.
export async function GET(request: NextRequest) {
  const token = getTokenFromCookies(request)
  if (!token) return errorResponse('Authentication required', 401)
  const rlClaims = await verifyActiveToken(token)
  if (!rlClaims) return errorResponse('Invalid or expired session', 401)
  const limited = await rateLimitResponse(rlClaims.userId, 'nas-file')
  if (limited) return limited
  if (!isNasEnabled()) return errorResponse('NAS is not available', 403)

  const { searchParams } = new URL(request.url)
  const server = searchParams.get('server')
  const path = searchParams.get('path')
  const inline = searchParams.get('inline') === '1'
  if (!server || !path) return errorResponse('server and path are required', 400)
  if (!isSafeNasPath(path)) return errorResponse('That path is not allowed', 400)
  // Stopgap for gap A1 until file permissions (A4): identity documents are admin-only.
  if (isIdentityDocument(path) && !isAdminRole(rlClaims.role)) {
    return errorResponse('This file is restricted to admins', 403)
  }
  // Gap A4: folder access policies.
  const access = await folderAccessOrError(rlClaims.userId)
  if (access instanceof Response) return access
  if (!access.canRead(server, path)) return errorResponse(FOLDER_DENIED_MESSAGE, 403)

  try {
    const upstream = await nasDownload(server, path)
    if (!upstream.ok || !upstream.body) {
      return errorResponse(`Download failed (${upstream.status})`, 502)
    }
    const filename = path.split('/').filter(Boolean).pop() || 'download'
    const headers = new Headers()
    headers.set('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream')
    const len = upstream.headers.get('content-length')
    if (len) headers.set('Content-Length', len)
    // inline = view in the browser (PDFs/images); default = download.
    headers.set(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${filename.replace(/"/g, '')}"`,
    )
    headers.set('Cache-Control', 'private, no-store')
    return new Response(upstream.body, { status: 200, headers })
  } catch (e) {
    console.error('[GET /api/nas/download]', e)
    return errorResponse('The NAS did not answer. Try again in a moment.', 502)
  }
}
