import { type NextRequest, NextResponse } from 'next/server'

import { successResponse, errorResponse } from '@/lib/api-helpers'
import { forEachActiveOrg, isCronAuthorized } from '@/lib/cron'
import { runRagRetention } from '@/lib/privacy/retention'

// POST /api/cron/rag-retention[?dryRun=1] — gap A14: delete RagQueryLog and
// RagFeedback rows older than RAG_LOG_RETENTION_DAYS (default 365) for every
// company. Daily from .github/workflows/forgie-crons.yml. dryRun=1 counts only.
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isCronAuthorized(request)) return errorResponse('Unauthorized', 401)
  const dryRun = request.nextUrl.searchParams.get('dryRun') === '1'
  try {
    const results = await forEachActiveOrg(() => runRagRetention({ dryRun }))
    console.info('[cron/rag-retention]', JSON.stringify(results))
    return successResponse(results)
  } catch (error) {
    console.error('[cron/rag-retention]', error)
    return errorResponse('Retention sweep failed', 500)
  }
}
