import { type NextRequest } from 'next/server'

import { getTokenFromCookies, verifyToken } from '@/lib/auth'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { DISAPPEARING_OPTIONS, isDbError, setChatFlags, setDisappearing } from '@/lib/chat/service'

// Wallpapers are preset keys (see MessageThread WALLPAPERS), never free text.
const WALLPAPER_RE = /^[a-z0-9_-]{1,40}$/i
// The client's "mute always" sends 87600 hours (10 years), so that is the cap.
const MAX_MUTE_HOURS = 87600

// POST /api/chat/conversations/[id]/settings — per-user chat settings.
// Body: { archived?, pinned?, muteHours?, cleared?, wallpaper?: string|null,
//         disappearingSeconds?: number|null }
// muteHours: >0 mutes for that many hours, 0/null unmutes (use a huge value for "always").
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)
    const payload = verifyToken(token)
    if (!payload) return errorResponse('Invalid or expired session', 401)

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const flags: { isArchived?: boolean; isPinned?: boolean; muteUntil?: Date | null; cleared?: boolean; wallpaper?: string | null } = {}
    if (typeof body.archived === 'boolean') flags.isArchived = body.archived
    if (typeof body.pinned === 'boolean') flags.isPinned = body.pinned
    if (body.muteHours !== undefined) {
      // null unmutes. Anything else must be a real number of hours: an unbounded
      // value overflows the Date and fails the write.
      const h = body.muteHours === null ? 0 : body.muteHours
      if (typeof h !== 'number' || !Number.isFinite(h) || h < 0 || h > MAX_MUTE_HOURS) {
        return errorResponse(`muteHours must be a number from 0 to ${MAX_MUTE_HOURS}`, 400)
      }
      flags.muteUntil = h > 0 ? new Date(Date.now() + h * 3600 * 1000) : null
    }
    if (body.cleared === true) flags.cleared = true
    if ('wallpaper' in body) {
      // null or '' resets to the default wallpaper.
      const w = body.wallpaper
      if (w !== null && w !== '' && (typeof w !== 'string' || !WALLPAPER_RE.test(w))) {
        return errorResponse('Invalid wallpaper', 400)
      }
      flags.wallpaper = typeof w === 'string' && w ? w : null
    }
    let disappearing: number | null | undefined
    if (body.disappearingSeconds !== undefined) {
      const d = body.disappearingSeconds
      if (d === null || d === 0) disappearing = null
      else if (typeof d === 'number' && DISAPPEARING_OPTIONS.includes(d)) disappearing = d
      else return errorResponse('Unsupported disappearing messages timer', 400)
    }

    await setChatFlags(params.id, payload.userId, flags)
    if (disappearing !== undefined) {
      await setDisappearing(params.id, payload.userId, disappearing)
    }
    return successResponse({ ok: true })
  } catch (error) {
    if (!(error instanceof Error) || isDbError(error)) {
      console.error('[POST /api/chat/conversations/[id]/settings]', error)
      return errorResponse('An unexpected error occurred', 500)
    }
    const message = error.message
    return errorResponse(message, /Not a member/i.test(message) ? 403 : 400)
  }
}
