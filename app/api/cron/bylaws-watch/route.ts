/**
 * The bylaws source watcher's endpoint (scripts/bylaws-watch/watcher.py on
 * TRIJYA-3 calls it with the cron secret). Org: the NAS owner (trijya).
 *
 *   POST  {checks: CheckReport[], items: WatchItem[]}   record source checks; queue new files for review
 *   GET                                                  freshness: every source's last check and the problems (overdue state, broken source)
 *   GET   ?promote=1                                     approved watcher rows to copy to the NAS
 *   PATCH {id, server, path}                             the box copied an approved file to the NAS
 *
 * Nothing here approves a document: queued files are "proposed" rows in the
 * registry review screen (invariant I-5).
 */
import { type NextRequest } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { isCronAuthorized } from '@/lib/cron'
import { nasOrgId } from '@/lib/nas/client'
import { problems } from '@/lib/registry/freshness'
import { approvedToPromote, listChecks, markPromoted, parseCheck, parseItem, queueItems, recordChecks } from '@/lib/registry/watch-store'
import { runWithOrg } from '@/lib/tenant-context'

export const dynamic = 'force-dynamic'

const MAX_CHECKS = 200
const MAX_ITEMS = 50

function missingTable(e: unknown): boolean {
  const code = (e as { code?: string }).code
  return code === 'P2021' || code === 'P2022'
}

export async function POST(request: NextRequest) {
  if (!isCronAuthorized(request)) return errorResponse('Unauthorized', 401)
  const body = await request.json().catch(() => null)
  const rawChecks: unknown[] = Array.isArray(body?.checks) ? body.checks : []
  const rawItems: unknown[] = Array.isArray(body?.items) ? body.items : []
  if (rawChecks.length > MAX_CHECKS || rawItems.length > MAX_ITEMS) return errorResponse(`At most ${MAX_CHECKS} checks and ${MAX_ITEMS} files per call`, 413)
  const checks = rawChecks.map(parseCheck)
  const items = rawItems.map(parseItem)
  const bad = checks.findIndex((c) => !c)
  const badItem = items.findIndex((i) => !i)
  if (bad >= 0) return errorResponse(`checks[${bad}] is not a valid check`, 400)
  if (badItem >= 0) return errorResponse(`items[${badItem}] is not a valid file`, 400)
  try {
    return await runWithOrg(nasOrgId(), async () => {
      const recorded = await recordChecks(checks as NonNullable<(typeof checks)[number]>[])
      const queued = await queueItems(items as NonNullable<(typeof items)[number]>[])
      return successResponse({ recorded, queued })
    })
  } catch (e) {
    if (missingTable(e)) return errorResponse('The source-check table is not in this database yet (prisma/manual/2026-12-09-bylaws-source-checks.sql)', 503)
    console.error('[POST /api/cron/bylaws-watch]', e instanceof Error ? e.message.slice(0, 300) : e)
    return errorResponse('Could not record the watch report', 500)
  }
}

export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) return errorResponse('Unauthorized', 401)
  try {
    return await runWithOrg(nasOrgId(), async () => {
      if (request.nextUrl.searchParams.get('promote') === '1') return successResponse({ promote: await approvedToPromote() })
      const checks = await listChecks()
      return successResponse({ checks, problems: problems(checks), checkedAt: new Date().toISOString() })
    })
  } catch (e) {
    if (missingTable(e)) return errorResponse('The source-check table is not in this database yet', 503)
    console.error('[GET /api/cron/bylaws-watch]', e instanceof Error ? e.message.slice(0, 300) : e)
    return errorResponse('Could not read the watch state', 500)
  }
}

export async function PATCH(request: NextRequest) {
  if (!isCronAuthorized(request)) return errorResponse('Unauthorized', 401)
  const body = await request.json().catch(() => null)
  const { id, server, path } = (body ?? {}) as { id?: unknown; server?: unknown; path?: unknown }
  if (typeof id !== 'string' || typeof server !== 'string' || typeof path !== 'string') return errorResponse('id, server and path are required', 400)
  try {
    const ok = await runWithOrg(nasOrgId(), () => markPromoted(id, server, path))
    return ok ? successResponse({ promoted: id }) : errorResponse('No approved watcher row with that id, or the NAS path is not valid', 404)
  } catch (e) {
    console.error('[PATCH /api/cron/bylaws-watch]', e instanceof Error ? e.message.slice(0, 300) : e)
    return errorResponse('Could not record the promotion', 500)
  }
}
