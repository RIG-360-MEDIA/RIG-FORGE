/** The way from Forge's page to the person's Drive, only to look up a folder. The worker uses its own door. */
import type { CoworkerDb } from './db'
import { withFolder, type FolderEyes, type FolderKept } from './drive-folder'
import { makeGoogleDoor } from './google'
import type { Person } from './passkeys'
import { NotDoneError } from './tools'

let pretended: FolderEyes | null = null
/** Only tests call this: no real Google is ever asked there. */
export const pretendFolders = (eyes: FolderEyes | null): void => { pretended = eyes }

export const pageFolders: FolderEyes = (who, a) => (pretended ?? makeGoogleDoor({ wholeMail: false }).drive.folders)(who, a)

/** The settings a page sends, with their folder looked up. The folder that a job has already is not looked up again. */
export async function folderSet<T extends { folder?: string | null; folderId?: string | null; folderOwner?: string | null }>(c: { db: CoworkerDb; who: Person }, sent: T, scheduleId: string | null = null): Promise<{ ok: true; x: T & Partial<FolderKept> } | { ok: false; why: string }> {
  // Whose it is, is never taken from the page.
  const x: T = { ...sent, folderOwner: undefined }
  if (scheduleId && x.folder) {
    const [s] = await c.db.tx((q) => q<{ name: string | null; id: string | null; owner: string | null }>(`SELECT "driveFolder" AS "name", "driveFolderId" AS "id", "driveFolderOwner" AS "owner" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, c.who.orgId, c.who.userId, scheduleId))
    if (s?.id && s.name === x.folder && (!x.folderId || x.folderId === s.id)) return { ok: true, x: { ...x, folder: s.name, folderId: s.id, folderOwner: s.owner } }
  }
  try { return await withFolder(c.db, pageFolders, c.who, x) } catch (e) {
    if (e instanceof NotDoneError) return { ok: false, why: e.message }
    throw e
  }
}
