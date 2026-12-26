import { type NextRequest } from 'next/server'

import { isAdminRole } from '@/lib/auth'
import { authenticateActive } from '@/lib/authz'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { isNasEnabled, nasList, nasUpload } from '@/lib/nas/client'
import { baseName, isSafeNasPath } from '@/lib/nas/path'
import { FOLDER_DENIED_MESSAGE, folderAccessOrError } from '@/lib/nas/folder-access'
import { isBylawsPath } from '@/lib/nas/bylaws-crawl'
import { isExtractable } from '@/lib/nas/extract'
import { getOrgId } from '@/lib/tenant-context'
import { doorFor } from '@/lib/rag/forge-door/config'
import { UPLOAD_NOTE } from '@/lib/rag/forge-door/files'
import { indexNasFile, isRagIndexingEnabled, markNasPending } from '@/lib/rag/index-nas-file'
import { indexBylawsFile, isBylawsIndexingEnabled, markBylawsPending } from '@/lib/rag/index-bylaws-file'

export const runtime = 'nodejs'
// Allow large-ish uploads (drawings/PDFs). Next caps body at 4MB by default for
// route handlers only via config; App Router streams FormData so this is fine.
export const maxDuration = 120

// POST /api/nas/upload?server=WD&path=/folder  (multipart form, field "file")
export async function POST(request: NextRequest) {
  // Live role and active check (gaps A5, A6): the bylaws rule below needs the
  // current role, not the one baked into a 7-day token.
  const caller = await authenticateActive(request)
  if (!caller) return errorResponse('Authentication required', 401)
  if (!isNasEnabled()) return errorResponse('NAS is not available', 403)

  const { searchParams } = new URL(request.url)
  const server = searchParams.get('server')
  const path = searchParams.get('path') || '/'
  if (!server) return errorResponse('server is required', 400)
  if (!isSafeNasPath(path)) return errorResponse('That path is not allowed', 400)
  // Gap A4: no uploads into a folder the caller may not open.
  const access = await folderAccessOrError(caller.userId)
  if (access instanceof Response) return access
  if (!access.canRead(server, path)) return errorResponse(FOLDER_DENIED_MESSAGE, 403)

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return errorResponse('Expected multipart form data', 400)
  }
  const file = form.get('file')
  if (!(file instanceof File)) return errorResponse('file field is required', 400)

  // Gap A6: a file in a bylaws folder becomes firm-wide "law" in every answer.
  // Only admins may add one, and an existing bylaws file is never overwritten
  // (a changed bylaw is a new file, so the old one stays on record).
  const targetPath = `${path.replace(/\/$/, '')}/${baseName(file.name)}`
  if (isBylawsPath(targetPath)) {
    if (!isAdminRole(caller.role)) {
      return errorResponse('Only admins can add files to the bylaws folders', 403)
    }
    let existing: string[]
    try {
      existing = (await nasList(server, path)).items.map((i) => i.name.toLowerCase())
    } catch {
      return errorResponse('Could not check the bylaws folder; try again', 503)
    }
    if (existing.includes(baseName(file.name).toLowerCase())) {
      return errorResponse('A bylaws file with this name already exists; rename the new file instead of replacing it', 409)
    }
    console.info('[bylaws-upload]', { by: caller.userId, server, path: targetPath, bytes: file.size })
  }

  try {
    const res = await nasUpload(server, path, file, file.name)
    // The connector saves under the file's base name; index it under the same one.
    const fullPath = `${path.replace(/\/$/, '')}/${baseName(file.name)}`
    const inBylawsFolder = isBylawsPath(fullPath)
    // The new library takes files in by its own listing of the office drive; the old one is not filled any more.
    if (doorFor(getOrgId())) return successResponse({ ...res, ...(isExtractable(file.name) ? { note: UPLOAD_NOTE } : {}) })

    // Bylaws files go ONLY into the separate bylaws index, never the general
    // one — keeps the two RAG pipelines fully independent (see lib/rag/index-bylaws-file.ts).
    // The indexers report failures as a returned outcome rather than by
    // throwing, so log those explicitly — otherwise a failed index would only
    // be visible in the tracking table, never in the server logs.
    const report = (tag: string) => (outcome: Awaited<ReturnType<typeof indexNasFile>>) => {
      if (outcome.status === 'failed') console.warn(`[${tag}] ${fullPath}: ${outcome.reason}`)
      else if (outcome.status === 'indexed' && outcome.warning) console.warn(`[${tag}] ${fullPath}: ${outcome.warning}`)
    }
    // Only files the indexer can actually read are tracked. A photo, DWG or
    // video would otherwise get a PENDING row that nothing ever resolves (the
    // indexer skips them without writing), and the retry cron would re-fetch
    // those same files every run.
    const indexable = isExtractable(file.name)
    if (indexable && inBylawsFolder && isBylawsIndexingEnabled()) {
      const organizationId = getOrgId()
      // Write a PENDING row BEFORE the detached chain starts: if Render
      // restarts mid-index, this leaves a real row for the retry queue
      // (app/api/cron/rag-retry) to pick up, instead of no row at all.
      await markBylawsPending(organizationId, server, fullPath).catch(() => {})
      file
        .arrayBuffer()
        .then((buf) => indexBylawsFile(organizationId, server, fullPath, Buffer.from(buf)))
        .then(report('bylaws-rag'))
        .catch((e) => console.error('[bylaws-rag] indexing failed:', e))
    } else if (indexable && !inBylawsFolder && isRagIndexingEnabled()) {
      const organizationId = getOrgId()
      await markNasPending(organizationId, server, fullPath).catch(() => {})
      // Fire-and-forget — don't make the uploader wait on embedding/indexing.
      file
        .arrayBuffer()
        .then((buf) => indexNasFile(organizationId, server, fullPath, Buffer.from(buf)))
        .then(report('nas-rag'))
        .catch((e) => console.error('[nas-rag] indexing failed:', e))
    }
    return successResponse(res)
  } catch (e) {
    return errorResponse(e instanceof Error ? e.message : 'NAS upload failed', 502)
  }
}
