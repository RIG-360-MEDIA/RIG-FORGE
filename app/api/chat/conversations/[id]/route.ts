import { type NextRequest } from 'next/server'

import { getTokenFromCookies, verifyToken } from '@/lib/auth'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isDbError, renameGroup, setGroupImage, setGroupSettings } from '@/lib/chat/service'

function statusFor(message: string): number {
  return /admin|Not a member/i.test(message) ? 403 : 400
}

const MAX_TITLE = 100
const MAX_DESCRIPTION = 1000
const MAX_IMAGE_URL = 2000

// The group photo is rendered as an <img src> for every member, so only our own
// media proxy or a plain https URL is allowed (no javascript:, data:, http:).
function isAllowedImageUrl(url: string): boolean {
  if (url.length > MAX_IMAGE_URL) return false
  if (url.startsWith('/api/chat/media/')) {
    return !/[\s\\%]/.test(url) && !url.split('/').some((s) => s === '..' || s === '.')
  }
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

// PATCH /api/chat/conversations/[id] — update group: { title?, imageUrl? }
// (imageUrl is normally set via the /image upload route; accepted here too.)
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)
    const payload = verifyToken(token)
    if (!payload) return errorResponse('Invalid or expired session', 401)

    let body: Record<string, unknown>
    try {
      body = (await request.json()) as Record<string, unknown>
    } catch {
      return errorResponse('Request body must be valid JSON', 400)
    }

    // Validate every field before writing any, so a bad one does not leave a
    // half-applied update behind.
    if (typeof body.title === 'string' && body.title.trim().length > MAX_TITLE) {
      return errorResponse(`Group name must be ${MAX_TITLE} characters or fewer`, 400)
    }
    if (typeof body.description === 'string' && body.description.trim().length > MAX_DESCRIPTION) {
      return errorResponse(`Description must be ${MAX_DESCRIPTION} characters or fewer`, 400)
    }
    const imageUrl = 'imageUrl' in body ? body.imageUrl : undefined
    if (imageUrl !== undefined && imageUrl !== null && imageUrl !== '') {
      if (typeof imageUrl !== 'string' || !isAllowedImageUrl(imageUrl)) {
        return errorResponse('Invalid image URL', 400)
      }
    }

    if (typeof body.title === 'string') {
      await renameGroup(params.id, payload.userId, body.title)
    }
    if (imageUrl !== undefined) {
      await setGroupImage(params.id, payload.userId, (imageUrl as string | null) || null)
    }
    if (typeof body.description === 'string' || typeof body.onlyAdminsCanSend === 'boolean') {
      await setGroupSettings(params.id, payload.userId, {
        description: typeof body.description === 'string' ? body.description : undefined,
        onlyAdminsCanSend: typeof body.onlyAdminsCanSend === 'boolean' ? body.onlyAdminsCanSend : undefined,
      })
    }
    return successResponse({ ok: true })
  } catch (error) {
    if (!(error instanceof Error) || isDbError(error)) {
      console.error('[PATCH /api/chat/conversations/[id]]', error)
      return errorResponse('An unexpected error occurred', 500)
    }
    return errorResponse(error.message, statusFor(error.message))
  }
}
