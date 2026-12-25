/** The signed-in person of the firm, for the small routes of the new system. A Response is the refusal to send. */
import { type NextRequest } from 'next/server'

import { errorResponse } from '@/lib/api-helpers'
import { getTokenFromCookies } from '@/lib/auth'
import { verifyActiveToken } from '@/lib/authz'
import { getOrgId } from '@/lib/tenant-context'

import { doorFor, type DoorAccess } from './config'

export async function doorPerson(request: NextRequest): Promise<{ userId: string; access: DoorAccess } | Response> {
  const token = getTokenFromCookies(request)
  if (!token) return errorResponse('Authentication required', 401)
  const claims = await verifyActiveToken(token)
  if (!claims) return errorResponse('Invalid or expired session', 401)
  if (claims.isExternal) return errorResponse('Not available for this account', 403)
  const access = doorFor(getOrgId())
  if (!access) return errorResponse('This is not available for your organization', 404)
  return { userId: claims.userId, access }
}
