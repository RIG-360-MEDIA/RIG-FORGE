import { type NextRequest, NextResponse } from 'next/server'

import { errorResponse } from '@/lib/api-helpers'
import { isCronAuthorized } from '@/lib/cron'
import { healthLimitResponse } from '@/lib/ops/health-limit'
import { accessHeaders } from '@/lib/nas/client'
import { providerHealth } from '@/lib/ops/provider-health'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET /api/health/providers  (header x-cron-secret)
//
// Gap F9: can production write answers? Checks every configured cloud key
// against its provider's model list (no tokens spent) and the office brain's
// /brain/health. 503 when no provider can answer. Polled by the box monitor
// (scripts/ops/forge_monitor.py). Never returns key values.
export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!isCronAuthorized(request)) return errorResponse('Authentication required', 401)
  const limited = healthLimitResponse('providers')
  if (limited) return limited
  const health = await providerHealth(process.env, accessHeaders())
  return NextResponse.json(
    { at: new Date().toISOString(), ...health },
    { status: health.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  )
}
