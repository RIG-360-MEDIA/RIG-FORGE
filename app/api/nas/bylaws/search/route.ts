import { type NextRequest, NextResponse } from 'next/server'

import { getTokenFromCookies } from '@/lib/auth'
import { verifyActiveToken } from '@/lib/authz'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isNasEnabled } from '@/lib/nas/client'
import { getOrgId } from '@/lib/tenant-context'
import { isBylawsIndexingEnabled } from '@/lib/rag/index-bylaws-file'
import { embedQuery } from '@/lib/rag/embeddings'
import { searchChunksConstrained, BYLAWS_COLLECTION } from '@/lib/rag/qdrant'
import { describeConstraints, isConstrained } from '@/lib/rag/query-match'
import { primeFlagOverrides } from '@/lib/config/runtime-flags'
import { retrieve } from '@/lib/rag/answer'
import { retrievalV2Enabled } from '@/lib/rag/v2/settings'

export const runtime = 'nodejs'

// POST /api/nas/bylaws/search — any authenticated user on the bylaws-owning
// org. Direct semantic search over the bylaws index, independent of the
// Forgie chatbot/LLM (works even when ASSISTANT_ENABLED=false) — same
// underlying pipeline the bylaws_search assistant tool uses.
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    // S1.08: the kill-switch overrides are read before any flag (RAG_RETRIEVAL_V2, RAG_RRF_K).
    await primeFlagOverrides()
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)
    const rlClaims = await verifyActiveToken(token)
    if (!rlClaims) return errorResponse('Invalid or expired session', 401)
    const limited = await rateLimitResponse(rlClaims.userId, 'rag-search')
    if (limited) return limited
    if (!isNasEnabled()) return errorResponse('Bylaws search is not available', 403)
    if (!isBylawsIndexingEnabled()) return errorResponse('Bylaws search is not configured for this deployment', 503)

    const body = await request.json().catch(() => null)
    const query = typeof body?.query === 'string' ? body.query.trim() : ''
    if (!query) return errorResponse('query is required', 400)
    if (query.length > 1000) return errorResponse('query must not exceed 1000 characters', 400)
    // Number.isFinite rejects NaN/Infinity (typeof NaN === 'number', so the old
    // check let NaN straight through to Qdrant), and Math.floor stops a
    // fractional limit such as 2.7 being sent as-is.
    const limit = typeof body?.limit === 'number' && Number.isFinite(body.limit)
      ? Math.min(Math.max(Math.floor(body.limit), 1), 20)
      : 8

    // B1 (S1.08): with RAG_RETRIEVAL_V2 on, search through retrieval v2 exactly as
    // the Bylaws answer path does (retrieve(), same flag and precedence:
    // kill-switch override > env > config/flags.json). Off: today's v1 search below.
    if (retrievalV2Enabled()) {
      const r = await retrieve('bylaws', query, limit)
      return successResponse({
        query,
        requirement: r.requirement,
        allMatched: r.allMatched,
        ...(r.languageNotice ? { languageNotice: r.languageNotice } : {}),
        matches: r.passages.map((p) => ({
          server: p.server, path: p.path, fileName: p.fileName,
          score: Math.round(p.score * 1000) / 1000, matchType: 'hybrid' as const, excerpt: p.text,
          ...(p.matchedRow ? { matchedRow: p.matchedRow } : {}),
          ...(p.section ? { section: p.section } : {}),
          ...(p.values ? { values: p.values } : {}),
        })),
      })
    }

    const vector = await embedQuery(query)
    // Every part of the question (topic + plot area) must hold for the same
    // passage; see lib/rag/query-match.ts.
    const { hits, constraints, allMatched, languageNotice } = await searchChunksConstrained(getOrgId(), vector, query, limit, BYLAWS_COLLECTION)

    return successResponse({
      query,
      // What every result had to satisfy, e.g. "FAR and a 2,000 sq m plot";
      // null when the question named no topic or area.
      requirement: isConstrained(constraints) ? describeConstraints(constraints) : null,
      allMatched,
      ...(languageNotice ? { languageNotice } : {}),
      matches: hits.map((h) => ({
        server: h.server, path: h.path, fileName: h.fileName,
        score: Math.round(h.score * 1000) / 1000, matchType: h.matchType, excerpt: h.text,
        ...('matchedRow' in h && h.matchedRow ? { matchedRow: h.matchedRow } : {}),
        ...('section' in h && h.section ? { section: h.section } : {}),
        ...('values' in h && h.values ? { values: h.values } : {}),
      })),
    })
  } catch (error) {
    // Log the detail server-side only. The raw message used to be returned to
    // the browser, and Qdrant/HF errors can include the internal service URL.
    console.error('[POST /api/nas/bylaws/search]', error)
    return errorResponse('Bylaws search failed. Please try again.', 500)
  }
}
