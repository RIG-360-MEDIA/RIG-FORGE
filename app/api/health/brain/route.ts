import { type NextRequest, NextResponse } from 'next/server'

import { errorResponse } from '@/lib/api-helpers'
import { isCronAuthorized } from '@/lib/cron'
import { healthLimitResponse } from '@/lib/ops/health-limit'
import { accessHeaders } from '@/lib/nas/client'
import { brainBaseUrl, brainHealthReport } from '@/lib/llm/brain-client'
import { localLimiterStats } from '@/lib/llm/provider'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET /api/health/brain  (header x-cron-secret)
//
// Plan ST4.02.01: the brain host's own health and version as the app sees
// them (SHA, model hash, queue, slots, GPU memory, runtime, quantisation,
// chat-template hash, log_bodies), each field checked, plus this process's
// local slot and queue use. 503 unless every field is present, the model is
// loaded and log_bodies is false. Never returns secrets or prompt text.
export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!isCronAuthorized(request)) return errorResponse('Authentication required', 401)
  const limited = healthLimitResponse('brain')
  if (limited) return limited
  const report = await brainHealthReport(brainBaseUrl(), accessHeaders())
  return NextResponse.json(
    { at: new Date().toISOString(), ...report, appQueue: localLimiterStats() },
    { status: report.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  )
}
