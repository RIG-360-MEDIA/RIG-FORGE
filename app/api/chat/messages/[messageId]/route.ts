import { type NextRequest } from 'next/server'

import { getTokenFromCookies, verifyToken } from '@/lib/auth'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { editMessage, deleteForEveryone, isDbError } from '@/lib/chat/service'

function statusFor(message: string): number {
  return /your own|deleted|window|text messages|Not a member/i.test(message) ? 403 : 400
}

// Service errors are human and safe to echo; a database error is not.
function failure(error: unknown) {
  if (!(error instanceof Error) || isDbError(error)) {
    console.error('[/api/chat/messages/[messageId]]', error)
    return errorResponse('An unexpected error occurred', 500)
  }
  return errorResponse(error.message, statusFor(error.message))
}

// PATCH /api/chat/messages/[messageId] — edit own text message ({ content }).
export async function PATCH(request: NextRequest, { params }: { params: { messageId: string } }) {
  try {
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)
    const payload = verifyToken(token)
    if (!payload) return errorResponse('Invalid or expired session', 401)

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const content = typeof body.content === 'string' ? body.content : ''
    if (!content.trim()) return errorResponse('content is required', 400)

    const message = await editMessage(params.messageId, payload.userId, content)
    return successResponse({ message })
  } catch (error) {
    return failure(error)
  }
}

// DELETE /api/chat/messages/[messageId] — delete own message for everyone.
export async function DELETE(request: NextRequest, { params }: { params: { messageId: string } }) {
  try {
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)
    const payload = verifyToken(token)
    if (!payload) return errorResponse('Invalid or expired session', 401)

    await deleteForEveryone(params.messageId, payload.userId)
    return successResponse({ ok: true })
  } catch (error) {
    return failure(error)
  }
}
