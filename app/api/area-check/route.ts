import { type NextRequest, type NextResponse } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { authenticateActive } from '@/lib/authz'
import { checkAreaStatement } from '@/lib/area/check'
import { FOLDER_DENIED_MESSAGE, folderAccessOrError } from '@/lib/nas/folder-access'
import { joinPassages } from '@/lib/redline/diff'
import { doorFor } from '@/lib/rag/forge-door/config'
import { areaScreen } from '@/lib/rag/forge-door/files'
import { COLLECTION, listDocumentPassages } from '@/lib/rag/qdrant'
import { rateLimitResponse } from '@/lib/security/rate-limit-response'
import { getOrgId } from '@/lib/tenant-context'

const SHEET = /\.(xlsx?|xlsm|csv|ods)$/i

// GET /api/area-check?server=<s>&path=<p>
// Recomputes the totals, sq m / sq ft pairs and FAR / coverage arithmetic of an
// indexed spreadsheet on the NAS (feature 8). Folder access rules apply (A4).
export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await authenticateActive(request)
  if (!caller) return errorResponse('Authentication required', 401)
  const limited = await rateLimitResponse(caller.userId, 'rag-search')
  if (limited) return limited
  const q = new URL(request.url).searchParams
  const server = q.get('server')?.trim().slice(0, 200) ?? ''
  const path = q.get('path')?.trim().slice(0, 1000) ?? ''
  if (!server || !path) return errorResponse('server and path are required', 400)
  if (!SHEET.test(path)) return errorResponse('Only spreadsheets can be checked', 400)
  const access = await folderAccessOrError(caller.userId)
  if (access instanceof Response) return access
  if (!access.canRead(server, path)) return errorResponse(FOLDER_DENIED_MESSAGE, 403)
  if (doorFor(getOrgId())) return areaScreen(server, path)
  try {
    const rows = (await listDocumentPassages(getOrgId(), COLLECTION, path, 2000)).filter((r) => r.server === server)
    if (rows.length === 0) return errorResponse('This file is not indexed yet', 404)
    const report = checkAreaStatement(joinPassages(rows.map((r) => r.text)))
    return successResponse({ server, path, fileName: rows[0].fileName, ...report })
  } catch (error) {
    console.error('[GET /api/area-check]', error)
    return errorResponse('Could not check this file', 503)
  }
}
