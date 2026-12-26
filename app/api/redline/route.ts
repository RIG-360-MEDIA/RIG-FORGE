import { type NextRequest, type NextResponse } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { authenticateActive } from '@/lib/authz'
import { doorFor } from '@/lib/rag/forge-door/config'
import { redlineScreen } from '@/lib/rag/forge-door/papers'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'
import { compactSame, redline } from '@/lib/redline/diff'
import { documentText, findDoc, orderPair } from '@/lib/redline/source'
import { getOrgId } from '@/lib/tenant-context'

// GET /api/redline?a=<docId>&b=<docId>
// Redline of two registry documents (feature 5): the older (or draft) one
// against the newer (or notified) one, decided by status, supersedes link and
// year. Deterministic diff; no language model.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await authenticateActive(request)
  if (!caller) return errorResponse('Authentication required', 401)
  const limited = await rateLimitResponse(caller.userId, 'rag-search')
  if (limited) return limited
  const p = new URL(request.url).searchParams
  const a = p.get('a')?.slice(0, 64), b = p.get('b')?.slice(0, 64)
  if (!a || !b) return errorResponse('Two documents (a and b) are required', 400)
  if (a === b) return errorResponse('Choose two different documents', 400)
  const door = doorFor(getOrgId())
  if (door) return redlineScreen(door, caller.userId, a, b)
  try {
    const [da, db] = await Promise.all([findDoc(a), findDoc(b)])
    if (!da || !db) return errorResponse('Document not found', 404)
    const [older, newer] = orderPair(da, db)
    const [ta, tb] = await Promise.all([documentText(older), documentText(newer)])
    if (!ta.text || !tb.text) return errorResponse(`${!ta.text ? older.fileName : newer.fileName} has no indexed text yet`, 409)
    const r = redline(ta.text, tb.text)
    return successResponse({ older, newer, passages: [ta.passages, tb.passages], ...r, segments: compactSame(r.segments, 2, r.rewritten) })
  } catch (error) {
    console.error('[GET /api/redline]', error)
    const msg = error instanceof Error && /unavailable/i.test(error.message) ? 'The document index is unavailable right now' : 'Could not compare the documents'
    return errorResponse(msg, 503)
  }
}
