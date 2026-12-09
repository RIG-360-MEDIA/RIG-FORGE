import { type NextRequest } from 'next/server'

import { errorResponse, isJsonObject, successResponse } from '@/lib/api-helpers'
import { groupForImport } from '@/lib/drawings/filename'
import { drawingFilesIn, normalizeFolder } from '@/lib/drawings/import'
import { DrawingError, drawingsGuard, importSheets } from '@/lib/drawings/store'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'

interface Ctx { params: { id: string } }

// POST /api/projects/:id/drawings/import — { folder, commit? }. Reads drawing file names under a NAS
// folder from the index (folder access rules apply), parses sheet number / revision / title, and
// returns what would be imported and what did not parse. With commit: true it adds them (new
// sheets, or a new revision of a known sheet; nothing is overwritten).
export async function POST(request: NextRequest, { params }: Ctx) {
  const g = await drawingsGuard(request, params.id)
  if ('response' in g) return g.response
  const limited = await rateLimitResponse(g.userId, 'rag-search')
  if (limited) return limited
  const body = await request.json().catch(() => null)
  if (!isJsonObject(body)) return errorResponse('Request body must be a JSON object', 400)
  const folder = normalizeFolder(body.folder)
  if (!folder) return errorResponse('A NAS folder such as /01 ARCHITECTURE/04 RESIDENTIAL/Project is required', 400)
  try {
    const files = await drawingFilesIn(g.userId, folder)
    if (files instanceof Response) return files
    const { sheets, failed } = groupForImport(files.paths)
    const preview = { folder, files: files.paths.length, hidden: files.hidden, truncated: files.truncated, sheets, failed: failed.slice(0, 200), failedCount: failed.length }
    if (body.commit !== true) return successResponse(preview)
    const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z')
    return successResponse({ ...preview, result: await importSheets(g.project.id, g.userId, sheets, today) }, 201)
  } catch (error) {
    if (error instanceof DrawingError) return errorResponse(error.message, error.status)
    console.error('[POST /api/projects/:id/drawings/import]', error)
    return errorResponse('Could not read that folder from the index', 503)
  }
}
