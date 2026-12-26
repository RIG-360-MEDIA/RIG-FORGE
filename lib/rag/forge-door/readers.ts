/**
 * Who a person is for the door. It shows a paper only to the people and groups
 * the paper is open to. Everybody of the firm is "staff"; which folders of the
 * office drive are shut for a person is decided in the app (Folder access) and
 * goes along with every question, so a change there counts at once.
 *
 * Only for people of the firm: never call it for an external (client) account.
 */
import type { ShutFolder } from '@/lib/nas/folder-policy'

export interface DoorReader {
  user: string
  groups: string[]
  /** Missing: the engine opens no office file at all for this person. */
  shut?: ShutFolder[]
}

export type FoldersOf = (userId: string) => Promise<ShutFolder[]>

/** For the rules only, which are open to everybody of the firm. */
export function readerFor(user: { id: string }): DoorReader {
  return { user: user.id, groups: ['staff'] }
}

async function fromApp(userId: string): Promise<ShutFolder[]> {
  const { shutFoldersFor } = await import('@/lib/nas/folder-access')
  return shutFoldersFor(userId)
}

/** For everything that may show office files. When the folders cannot be checked the rules still answer, and no office file does. */
export async function officeReaders(users: ReadonlyArray<{ id: string }>, foldersOf: FoldersOf = fromApp): Promise<DoorReader[]> {
  return Promise.all(users.map(async (user) => {
    try {
      return { ...readerFor(user), shut: await foldersOf(user.id) }
    } catch (error) {
      console.error('[forge-door] folder access could not be checked, no office files:', error instanceof Error ? error.name : 'failed')
      return readerFor(user)
    }
  }))
}
