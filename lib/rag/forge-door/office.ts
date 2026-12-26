/** Office passages of the door before anybody of the app sees them. */
import type { FolderAccess } from '@/lib/nas/folder-access'
import { isIdentityDocument, maskSensitive } from '@/lib/privacy/sensitive'

import type { OfficeFile } from './library-reply'

/**
 * The engine has checked every reader already. Here the app's own rules come on
 * top, the same as with the old library: folders the person may not open and
 * identity papers are dropped, and identity numbers inside a text are masked.
 */
export function showable(files: readonly OfficeFile[], folders: FolderAccess): OfficeFile[] {
  return folders.filter(files, (f) => f.file.server, (f) => f.file.path)
    .filter((f) => !isIdentityDocument(f.file.path) && !isIdentityDocument(f.paper))
    .map((f) => ({ ...f, body: maskSensitive(f.body).text }))
}
