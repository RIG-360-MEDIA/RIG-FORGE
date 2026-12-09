import { NextResponse } from 'next/server'

import { getOrgId } from '@/lib/tenant-context'

import { takeRateLimit, type LimitBucket } from './rate-limit'

/** null when allowed; otherwise a 429 with Retry-After (gap A9). */
export async function rateLimitResponse(userId: string, bucket: LimitBucket): Promise<NextResponse | null> {
  const r = await takeRateLimit(userId, bucket, Date.now(), getOrgId())
  if (r.allowed) return null
  return NextResponse.json(
    { data: null, error: `Too many requests. Try again in ${r.retryAfterSeconds} seconds.` },
    { status: 429, headers: { 'Retry-After': String(r.retryAfterSeconds) } },
  )
}
