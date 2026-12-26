import { type NextRequest, NextResponse } from 'next/server'

import { errorResponse } from '@/lib/api-helpers'
import { isCronAuthorized } from '@/lib/cron'
import { healthLimitResponse } from '@/lib/ops/health-limit'
import { RECALL_PROBES, type ProbeResult, rankOf, recallSummary } from '@/lib/ops/recall-check'
import { doorFor } from '@/lib/rag/forge-door/config'
import { recallHealth } from '@/lib/rag/forge-door/health'
import { retrieve } from '@/lib/rag/answer'
import { runWithOrg } from '@/lib/tenant-context'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET /api/health/recall  (header x-cron-secret)
//
// Gap F9: does search still find the right document for known client
// questions? Retrieval only (no answer, no provider tokens), the same search
// as the Bylaws and Central tabs. 503 when fewer than RECALL_MIN_HITS of the
// probes find their source document. Polled daily by the box monitor.
export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!isCronAuthorized(request)) return errorResponse('Authentication required', 401)
  const limited = healthLimitResponse('recall')
  if (limited) return limited
  const org = process.env.NAS_ORG_ID?.trim() || 'trijya'
  const t0 = Date.now()
  const door = doorFor(org)
  if (door) {
    const asked = await recallHealth(door)
    return NextResponse.json({ at: new Date().toISOString(), ms: Date.now() - t0, ...asked }, { status: asked.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
  }
  const results: ProbeResult[] = []
  // One at a time: this shares the embedder with real users.
  for (const probe of RECALL_PROBES) {
    try {
      const r = await runWithOrg(org, () =>
        retrieve('bylaws', probe.question, 8, probe.state ? { state: probe.state } : { area: probe.area ?? 'all-states' }),
      )
      const rank = rankOf(probe, r.passages.map((p) => p.path))
      results.push({ id: probe.id, hit: rank !== null, rank })
    } catch (e) {
      results.push({ id: probe.id, hit: false, rank: null, error: e instanceof Error ? e.message.slice(0, 160) : 'failed' })
    }
  }
  const summary = recallSummary(results)
  return NextResponse.json(
    { at: new Date().toISOString(), ms: Date.now() - t0, ...summary, results },
    { status: summary.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  )
}
