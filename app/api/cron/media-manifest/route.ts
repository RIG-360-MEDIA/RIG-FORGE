/**
 * GET /api/cron/media-manifest?cursor=&limit=
 *
 * Read by the backup box every night: the keys of all stored chat pictures and
 * files, each with a signed download link that lives one hour. The box so needs
 * MEDIA_BACKUP_SECRET only, never the signing secret or CRON_SECRET. Never cached.
 */
import { type NextRequest } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isMediaBackupAuthorized } from '@/lib/cron'
import { mediaManifestPage } from '@/lib/storage/media-manifest'
import { r2Configured } from '@/lib/storage/r2'

export const dynamic = 'force-dynamic'

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 500

export async function GET(request: NextRequest) {
  if (!isMediaBackupAuthorized(request)) return errorResponse('Unauthorized', 401)
  // Without it every page would be empty, which reads as "everything was deleted".
  if (!r2Configured()) return errorResponse('Storage not configured', 503)

  const query = request.nextUrl.searchParams
  const limit = Math.min(Math.max(Math.trunc(Number(query.get('limit'))) || DEFAULT_LIMIT, 1), MAX_LIMIT)
  try {
    const page = await mediaManifestPage(query.get('cursor') ?? '', limit)
    if (!page) return errorResponse('Invalid cursor', 400)
    const res = successResponse(page)
    res.headers.set('Cache-Control', 'no-store')
    return res
  } catch (error) {
    console.error('[GET /api/cron/media-manifest]', error)
    return errorResponse('An unexpected error occurred', 500)
  }
}
