import { type NextRequest, NextResponse } from 'next/server'

import { getTokenFromCookies } from '@/lib/auth'
import { verifyActiveToken } from '@/lib/authz'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isNasEnabled } from '@/lib/nas/client'
import { folderAccessOrError } from '@/lib/nas/folder-access'
import { getOrgId } from '@/lib/tenant-context'
import { isRagIndexingEnabled } from '@/lib/rag/index-nas-file'
import { embedQuery } from '@/lib/rag/embeddings'
import { searchChunksConstrained } from '@/lib/rag/qdrant'
import { doorFor } from '@/lib/rag/forge-door/config'
import { contentScreen } from '@/lib/rag/forge-door/files'
import { describeConstraints, isConstrained } from '@/lib/rag/query-match'

export const runtime = 'nodejs'

// POST /api/nas/content-search — search INSIDE the NAS documents (PDF, Word,
// Excel, text) by meaning, for the Files tab's "Search inside files". The
// index is built on TRIJYA-3 by scripts/nas-connector/nas_indexer.py for every
// file on the NAS however it got there, plus Forge's own upload hook. Same
// whole-question rules as the bylaws search (lib/rag/query-match.ts).
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)
    const rlClaims = await verifyActiveToken(token)
    if (!rlClaims) return errorResponse('Invalid or expired session', 401)
    const limited = await rateLimitResponse(rlClaims.userId, 'rag-search')
    if (limited) return limited
    if (!isNasEnabled()) return errorResponse('NAS is not available', 403)
    const door = doorFor(getOrgId())
    if (!door && !isRagIndexingEnabled()) return errorResponse('Content search is not configured for this deployment', 503)

    const body = await request.json().catch(() => null)
    const query = typeof body?.query === 'string' ? body.query.trim() : ''
    if (!query) return errorResponse('query is required', 400)
    if (query.length > 1000) return errorResponse('query must not exceed 1000 characters', 400)
    const limit = typeof body?.limit === 'number' && Number.isFinite(body.limit)
      ? Math.min(Math.max(Math.floor(body.limit), 1), 30)
      : 15

    // Gap A4: folder access policies; passages from refused folders are dropped.
    const access = await folderAccessOrError(rlClaims.userId)
    if (access instanceof Response) return access
    if (door) return await contentScreen(door, rlClaims.userId, query, limit, access)

    const vector = await embedQuery(query)
    const found = await searchChunksConstrained(getOrgId(), vector, query, limit)
    const { constraints, allMatched } = found
    const hits = access.filter(found.hits, (h) => h.server, (h) => h.path)

    return successResponse({
      query,
      requirement: isConstrained(constraints) ? describeConstraints(constraints) : null,
      allMatched,
      matches: hits.map((h) => ({
        server: h.server, path: h.path, fileName: h.fileName,
        score: Math.round(h.score * 1000) / 1000, excerpt: h.text,
        ...('matchedRow' in h && h.matchedRow ? { matchedRow: h.matchedRow } : {}),
        ...('section' in h && h.section ? { section: h.section } : {}),
        ...('values' in h && h.values ? { values: h.values } : {}),
      })),
    })
  } catch (error) {
    // Detail server-side only: Qdrant / connector errors can carry internal URLs.
    console.error('[POST /api/nas/content-search]', error)
    return errorResponse('Content search failed. Please try again.', 500)
  }
}
