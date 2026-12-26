import { type NextRequest, NextResponse } from 'next/server'

import { getTokenFromCookies } from '@/lib/auth'
import { verifyActiveToken } from '@/lib/authz'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isNasEnabled } from '@/lib/nas/client'
import { isBylawsIndexingEnabled } from '@/lib/rag/index-bylaws-file'
import { doorFor } from '@/lib/rag/forge-door/config'
import { documentsScreen } from '@/lib/rag/forge-door/bylaws'
import { getOrgId } from '@/lib/tenant-context'
import { bylawsDocumentList } from '@/lib/rag/document-list'

export const runtime = 'nodejs'

/** A state name as the dropdown sends it: letters, spaces and a few marks. */
const STATE = /^[\p{L} .&()-]{2,60}$/u

// GET /api/nas/bylaws/documents?state=Uttarakhand | ?area=central | ?area=all-states
// The documents the tab searches, newest first, each with its date, where the
// date came from and whether it is superseded (client brief step 5).
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)
    const claims = await verifyActiveToken(token)
    if (!claims) return errorResponse('Invalid or expired session', 401)
    const limited = await rateLimitResponse(claims.userId, 'rag-search')
    if (limited) return limited
    const door = doorFor(getOrgId())
    if (!door && !isNasEnabled()) return errorResponse('Bylaws search is not available', 403)
    if (!door && !isBylawsIndexingEnabled()) return errorResponse('Bylaws search is not configured for this deployment', 503)
    const params = request.nextUrl.searchParams
    const state = params.get('state')?.trim() || undefined
    const area = params.get('area')?.trim() || undefined
    if (state && !STATE.test(state)) return errorResponse('Unknown state', 400)
    if (area && area !== 'central' && area !== 'all-states') return errorResponse('Unknown area', 400)
    if (door) return await documentsScreen(door, claims.userId, state ? { state } : { central: area === 'central', statesOnly: area === 'all-states' })
    const documents = await bylawsDocumentList({ state, area: state ? undefined : (area as 'central' | 'all-states' | undefined) })
    return successResponse({ documents })
  } catch (error) {
    console.error('[GET /api/nas/bylaws/documents]', error)
    return errorResponse('Could not list the documents. Please try again.', 500)
  }
}
