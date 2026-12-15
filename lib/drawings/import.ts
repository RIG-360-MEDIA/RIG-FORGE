/**
 * Drawing files under a NAS folder, from the firm's search index, limited to
 * what the caller may open (folder access rules; fails closed).
 */
import { NextResponse } from 'next/server'

import { errorResponse } from '@/lib/api-helpers'
import { FOLDER_DENIED_MESSAGE, folderAccessOrError, loadFolderPolicies } from '@/lib/nas/folder-access'
import { COLLECTION, listDocumentPaths } from '@/lib/rag/qdrant'
import { getOrgId } from '@/lib/tenant-context'

import { looksLikeDrawing } from './filename'

export { normalizeFolder } from './filename'

export const IMPORT_MAX_FILES = 2000

/** Paths in `folder` (and below) that look like drawings and that the caller may read on every NAS. */
export async function drawingFilesIn(userId: string, folder: string): Promise<{ paths: string[]; hidden: number; truncated: boolean } | NextResponse> {
  const access = await folderAccessOrError(userId)
  if (access instanceof NextResponse) return access
  // The index lists paths without their NAS, so a path must be readable on every NAS a rule names.
  const servers = ['', ...new Set((await loadFolderPolicies()).map((p) => p.server).filter((s): s is string => !!s))]
  const readable = (p: string) => servers.every((s) => access.canRead(s, p))
  if (!readable(folder)) return errorResponse(FOLDER_DENIED_MESSAGE, 403)
  const prefix = folder.toLowerCase() + '/'
  const inFolder = (await listDocumentPaths(getOrgId(), COLLECTION)).filter((p) => p.toLowerCase().startsWith(prefix) && looksLikeDrawing(p.split('/').pop() ?? ''))
  const paths = inFolder.filter(readable)
  return { paths: paths.slice(0, IMPORT_MAX_FILES), hidden: inFolder.length - paths.length, truncated: paths.length > IMPORT_MAX_FILES }
}
