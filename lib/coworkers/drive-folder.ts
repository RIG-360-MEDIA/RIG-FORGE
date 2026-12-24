/**
 * "Only the folder Tenders": anybody can share a folder with that name. So the folder is looked up in the person's Drive
 * once, shown with its owner, and from then on only its number at Google counts. Who counts as one of the firm is read from
 * the firm's own list of people, never from the end of an address: gmail.com is nobody's firm.
 */
import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'

export interface FolderSeen { id: string; name: string; /** Address of its owner. null: it lies in a shared drive. */ owner: string | null; mine: boolean }
/** The one question to Drive this needs. */
export type FolderEyes = (who: Person, a: { name: string } | { id: string }) => Promise<FolderSeen[]>
export interface FolderChoice extends FolderSeen { whose: 'you' | 'firm' | 'outside' }
export interface FolderKept { folder: string | null; folderId: string | null; folderOwner: string | null }
export type FolderFault = 'no-such-folder' | 'which-folder'
const MOST = 10

/** Addresses of everybody who works here now: how they sign in, and the Google account they connected. No clients. */
export async function firmPeople(q: Query, orgId: string): Promise<Set<string>> {
  const rows = await q<{ a: string }>(
    `SELECT lower(x."a") AS "a" FROM "User" u LEFT JOIN "CustomRole" r ON r."id" = u."customRoleId" LEFT JOIN "GoogleIntegration" g ON g."userId" = u."id", LATERAL (VALUES (u."email"), (g."email")) x("a")
     WHERE u."organizationId" = $1 AND u."isActive" AND r."isExternal" IS NOT TRUE AND x."a" IS NOT NULL`, orgId)
  return new Set(rows.map((r) => r.a))
}
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
export const ownerInWords = (owner: string | null): string => owner ?? 'a shared drive'

/** Folders with this name, those of the person first and those of strangers last. */
export async function foldersNamed(db: CoworkerDb, eyes: FolderEyes, who: Person, a: { name: string } | { id: string }): Promise<FolderChoice[]> {
  const seen = await eyes(who, a)
  const people = await db.tx((q) => firmPeople(q, who.orgId))
  const whose = (f: FolderSeen): FolderChoice['whose'] => (f.mine ? 'you' : f.owner && people.has(f.owner.toLowerCase()) ? 'firm' : 'outside')
  const order = ['you', 'firm', 'outside']
  return seen.filter((f) => f.id !== '' && ('id' in a ? f.id === a.id : same(f.name, a.name))).map((f) => ({ ...f, whose: whose(f) })).sort((x, y) => order.indexOf(x.whose) - order.indexOf(y.whose)).slice(0, MOST)
}

/** One folder for sure, or why not. With no number given only a folder of the person or the firm is taken by itself. */
export async function folderFor(db: CoworkerDb, eyes: FolderEyes, who: Person, want: { folder: string; folderId?: string | null }): Promise<{ ok: true; folder: FolderChoice } | { ok: false; why: FolderFault; choices: FolderChoice[] }> {
  if (want.folderId) {
    const [f] = await foldersNamed(db, eyes, who, { id: want.folderId })
    return f && same(f.name, want.folder) ? { ok: true, folder: f } : { ok: false, why: 'no-such-folder', choices: [] }
  }
  const choices = await foldersNamed(db, eyes, who, { name: want.folder })
  const ours = choices.filter((f) => f.whose !== 'outside')
  return ours.length === 1 ? { ok: true, folder: ours[0]! } : { ok: false, why: choices.length === 0 ? 'no-such-folder' : 'which-folder', choices }
}
export const keptAs = (f: FolderChoice): FolderKept => ({ folder: f.name.trim().slice(0, 200), folderId: f.id, folderOwner: f.owner })

/** For the page: the settings with the folder looked up. A number the page sent is looked up too. */
export async function withFolder<T extends { folder?: string | null; folderId?: string | null }>(db: CoworkerDb, eyes: FolderEyes, who: Person, x: T): Promise<{ ok: true; x: T & Partial<FolderKept> } | { ok: false; why: FolderFault }> {
  if (x.folder === undefined && x.folderId === undefined) return { ok: true, x }
  if (!x.folder) return { ok: true, x: { ...x, folder: null, folderId: null, folderOwner: null } }
  const r = await folderFor(db, eyes, who, { folder: x.folder, folderId: x.folderId })
  return r.ok ? { ok: true, x: { ...x, ...keptAs(r.folder) } } : { ok: false, why: r.why }
}

/** For a coworker, before the card: it must name the folder by its number, so that the yes is for this folder and no other. */
export async function folderStop(db: CoworkerDb, eyes: FolderEyes | null, who: Person, s: { folder?: string | null; folderId?: string | null } | null | undefined): Promise<{ stop: string } | { folder: FolderChoice | null }> {
  if (!s?.folder) return s?.folderId ? { stop: 'a-folder-needs-its-name-too' } : { folder: null }
  if (!eyes) return { stop: 'google-drive-not-connected' }
  const r = await folderFor(db, eyes, who, { folder: s.folder, folderId: s.folderId })
  if (r.ok && s.folderId) return { folder: r.folder }
  const list = (r.ok ? [r.folder] : r.choices).map((f) => `folderId ${f.id} belongs to ${ownerInWords(f.owner)} (${{ you: 'the person', firm: 'a colleague', outside: 'somebody outside the firm' }[f.whose]})`)
  if (list.length === 0) return { stop: 'no-such-folder: ask the person for its exact name in Google Drive' }
  return { stop: `${r.ok ? 'say-which-folder: call this again with its folderId' : 'which-folder: ask the person whose it is, then give its folderId'}. ${list.join('; ')}` }
}
export const folderNote = (f: FolderChoice): { kind: 'warn' | 'info'; text: string } => f.whose === 'outside'
  ? { kind: 'warn', text: `The folder "${f.name.slice(0, 100)}" belongs to ${f.owner ? `${f.owner}, who is not of your firm` : 'a shared drive'}. Whoever may put files there can start this job.` }
  : { kind: 'info', text: `The folder "${f.name.slice(0, 100)}" belongs to ${f.whose === 'you' ? 'you' : f.owner}. Only files in this very folder count, not in another one with its name.` }
