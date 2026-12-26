import { type NextRequest, NextResponse } from 'next/server'

import { isCronAuthorized } from '@/lib/cron'
import { healthLimitResponse } from '@/lib/ops/health-limit'
import { errorResponse } from '@/lib/api-helpers'
import { ragConfigProblems } from '@/lib/rag/config'
import { embedQuery } from '@/lib/rag/embeddings'
import { BYLAWS_COLLECTION, COLLECTION, collectionStatus, isQdrantConfigured, searchChunks } from '@/lib/rag/qdrant'
import { doorFor } from '@/lib/rag/forge-door/config'
import { searchHealth } from '@/lib/rag/forge-door/health'
import { queryLogHealth, queryLogSelfTest } from '@/lib/rag/query-log'
import { runWithOrg } from '@/lib/tenant-context'

export const dynamic = 'force-dynamic'

// GET /api/health/search  (header x-cron-secret)
//
// Deep health check for search (gap F9). /api/health only proves the database
// answers; this proves the whole search path works: settings, the office box
// tunnel, the embedding model, both collections, and one real search. Returns
// 503 with the failing part named, so the hourly monitor
// (.github/workflows/search-monitor.yml) fails and notifies the owner.
// Secret-protected: it reports collection sizes and timings.

const PROBE = 'front setback for a 500 sq m residential plot'
// Below this the index has lost most of its documents (restore from backup).
const MIN_POINTS: Record<string, number> = { bylaws: 50_000, nas: 300_000 }

export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) return errorResponse('Authentication required', 401)
  const limited = healthLimitResponse('search')
  if (limited) return limited

  const report: Record<string, unknown> = { ok: false, at: new Date().toISOString() }
  const failures: string[] = []

  const qlOrg = process.env.NAS_ORG_ID?.trim() || 'trijya'
  const door = doorFor(qlOrg)
  if (door) {
    const asked = await searchHealth(door)
    Object.assign(report, asked.report)
    failures.push(...asked.failures)
  } else await checkOldLibrary(report, failures)

  // Gap G3: the question log must be writable, and writes must not be failing.
  const selfTest = await queryLogSelfTest(qlOrg)
  report.queryLog = { selfTest, ...queryLogHealth() }
  if (!selfTest.ok) failures.push('query log: write failed')

  report.ok = failures.length === 0
  if (failures.length) report.failures = failures
  return NextResponse.json(report, { status: failures.length ? 503 : 200, headers: { 'Cache-Control': 'no-store' } })
}

async function checkOldLibrary(report: Record<string, unknown>, failures: string[]): Promise<void> {
  const problems = ragConfigProblems()
  report.config = problems.length ? problems : 'ok'
  // Not secret; lets the owner confirm production matches the index (F3).
  report.embedder = { model: process.env.HF_EMBEDDING_MODEL ?? null, dims: process.env.HF_EMBEDDING_DIM ?? null }
  report.collections = { bylaws: BYLAWS_COLLECTION, nas: COLLECTION }
  if (problems.length) failures.push('config')
  if (!isQdrantConfigured()) failures.push('qdrant not configured')

  if (!failures.length) {
    for (const [name, collection] of [['bylaws', BYLAWS_COLLECTION], ['nas', COLLECTION]] as const) {
      try {
        const s = await collectionStatus(collection)
        report[name] = s
        if (s.points < MIN_POINTS[name]) failures.push(`${name}: only ${s.points} points`)
      } catch (e) {
        report[name] = { error: e instanceof Error ? e.message.slice(0, 200) : 'failed' }
        failures.push(`${name}: unavailable`)
      }
    }
    try {
      const t0 = Date.now()
      const vector = await embedQuery(PROBE)
      const embedMs = Date.now() - t0
      const t1 = Date.now()
      const org = process.env.NAS_ORG_ID?.trim() || 'trijya'
      const hits = await runWithOrg(org, () => searchChunks(org, vector, 5, BYLAWS_COLLECTION, 0))
      report.search = { embedMs, searchMs: Date.now() - t1, hits: hits.length }
      if (hits.length === 0) failures.push('search: no results for the probe question')
      if (embedMs > 15_000) failures.push(`embedding slow: ${embedMs} ms`)
    } catch (e) {
      report.search = { error: e instanceof Error ? e.message.slice(0, 200) : 'failed' }
      failures.push('search: failed')
    }
  }
}
