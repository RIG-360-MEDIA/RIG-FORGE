import { type NextRequest } from 'next/server'

import { getTokenFromCookies, verifyToken } from '@/lib/auth'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { sendMessage, isUserGmailEnabled } from '@/lib/assistant/tools/gmail'
import { isGoogleReauthError } from '@/lib/google/oauth'

// POST /api/google/gmail/send — { to, subject, body, cc? } — send / reply from RF.
export async function POST(request: NextRequest) {
  const token = getTokenFromCookies(request)
  if (!token) return errorResponse('Authentication required', 401)
  const payload = verifyToken(token)
  if (!payload) return errorResponse('Invalid or expired session', 401)

  try {
    const parsed = await request.json().catch(() => null)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return errorResponse('Request body must be a JSON object', 400)
    const body = parsed as Record<string, unknown>
    const to = String(body.to ?? '').trim()
    const subject = String(body.subject ?? '').trim()
    const text = String(body.body ?? '')
    if (!to || !text) return errorResponse('to and body are required', 400)
    if (/[\r\n]/.test(String(body.to ?? '') + String(body.cc ?? '') + String(body.subject ?? ''))) {
      return errorResponse('To, Cc and Subject must be on one line', 400)
    }
    if (!(await isUserGmailEnabled(payload.userId))) return errorResponse('Gmail not connected', 403)
    const result = await sendMessage(payload.userId, {
      to,
      subject: subject || '(no subject)',
      body: text,
      cc: typeof body.cc === 'string' ? body.cc : undefined,
    })
    return successResponse(result)
  } catch (error) {
    if (isGoogleReauthError(error)) return errorResponse('Reconnect your Google account to use Mail.', 401)
    console.error('[POST /api/google/gmail/send]', error)
    return errorResponse('Could not send the email. Try again in a moment.', 502)
  }
}
