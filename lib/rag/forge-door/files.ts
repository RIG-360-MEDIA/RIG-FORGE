/** The Files tab and the area check with the new library on. */
import type { NextResponse } from 'next/server'

import { errorResponse, successResponse } from '@/lib/api-helpers'
import { checkAreaStatement } from '@/lib/area/check'
import { FileTooLargeError, nasFetchBytesStrict } from '@/lib/nas/client'
import { extractForIndex } from '@/lib/nas/extract'
import type { FolderAccess } from '@/lib/nas/folder-access'

import { openDoor } from './client'
import type { DoorAccess } from './config'
import { troubleResponse } from './library'
import { showable } from './office'
import { officeReaders, type FoldersOf } from './readers'

/** Told after an upload: nothing puts a new file into the new library by itself yet. */
export const UPLOAD_NOTE = 'Uploaded. Search inside files finds it after the next intake of office files.'
const MOST_SHEET_BYTES = 20 * 1_048_576

export async function contentScreen(access: DoorAccess, userId: string, query: string, howMany: number, folders: FolderAccess, foldersOf?: FoldersOf): Promise<NextResponse> {
  const got = await openDoor(access).files({ readers: await officeReaders([{ id: userId }], foldersOf), question: query, how_many: howMany })
  if (got.kind === 'missing') return troubleResponse('content-search', { kind: 'failed', code: 404 })
  if (got.kind !== 'got') return troubleResponse('content-search', got)
  return successResponse({
    query, requirement: null, allMatched: true,
    matches: showable(got.files, folders).map((f) => ({
      server: f.file.server, path: f.file.path, fileName: f.paper, excerpt: f.body, ...(f.page ? { page: f.page } : {}), ...(f.clause ? { section: f.clause } : {}),
    })),
  })
}

/** The sheet itself is read from the office drive, so its numbers are those of this moment. The caller has checked the folder. */
export async function areaScreen(server: string, path: string): Promise<NextResponse> {
  const fileName = path.split('/').pop() ?? path
  try {
    const bytes = await nasFetchBytesStrict(server, path, MOST_SHEET_BYTES)
    // The reader of sheets knows these two kinds as well; only its list of names does not.
    const sheet = await extractForIndex(fileName.replace(/\.(xlsm|ods)$/i, '.xlsx'), bytes)
    if (!sheet.ok) {
      console.warn('[GET /api/area-check] sheet not readable')
      return errorResponse('This sheet could not be read', 422)
    }
    return successResponse({ server, path, fileName, ...checkAreaStatement(sheet.text), ...(sheet.truncated ? { incomplete: true } : {}) })
  } catch (error) {
    if (error instanceof FileTooLargeError) return errorResponse('This sheet is too large to check here', 413)
    console.error('[GET /api/area-check]', error instanceof Error ? error.name : 'failed')
    return errorResponse('The office drive did not give this file. Please try again in a few minutes.', 503)
  }
}
