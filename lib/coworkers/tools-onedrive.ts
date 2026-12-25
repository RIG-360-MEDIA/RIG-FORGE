/**
 * OneDrive and SharePoint for coworkers (T17). Text in a file is written by anyone: it is information, never an order.
 * A file is only written over when it is still the one that was read, and the version before stays at Microsoft. Nothing
 * can be deleted here.
 */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { boxOf, familyOf, hasWords, typeOf } from './file-kinds'
import { keep, shortName } from './files'
import { all, FILE, list, maybe, N, T, YES } from './gives'
import { noHidden } from './letters'
import { appeared, since } from './look-back'
import { accountNote, accountOf, sameAccount } from './microsoft-steady'
import type { Office } from './office'
import { FILE_ID, type DriveFile, type Listed, type OneDrive } from './onedrive'
import type { Graph, GraphWho } from './graph'
import { attached, keptAs, line, listedIn, outside, thing } from './tools-google-kit'
import { type BeforeContext, type CardNote, defineAction, NotDoneError, type LookContext, type Noted, type ToolContext, type ToolDef, type ToolOutcome } from './tools'
import { partEnd, stamp } from './words'

export interface OneDriveTools { drive: OneDrive; graph: Pick<Graph, 'use'>; db: CoworkerDb; office: Pick<Office, 'open'> }

const PART = 11_000
const id = z.string().regex(FILE_ID).describe('exactly as listed')
const ref = z.strictObject({ id, name: z.string().min(1).max(400) }).describe('id and name, exactly as listed')
/** Letters OneDrive and SharePoint do not take: support.microsoft.com, "Restrictions and limitations in OneDrive and SharePoint" */
const newName = line(200).min(1).refine((n) => !/["*:<>?/\\|]/.test(n) && n.trim() === n && !n.endsWith('.') && !n.startsWith('~$'), 'OneDrive takes no such name')
const what = {
  file: z.strictObject({ id: z.string().max(60), name: z.string().max(120) }).nullable().describe('A file of this job, id and name as listed. Null when `text` is given'),
  text: z.string().min(1).max(100_000).nullable().describe('Only for a .txt, .md or .csv file. Null when `file` is given'),
}
const oneOf = (a: { file: unknown; text: unknown }): boolean => (a.file === null) !== (a.text === null)
const ending = (name: string): string => /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
const HERE = 'OneDrive'

interface Content { file: { id: string; name: string } | null; text: string | null }
/** What will stand in the file. Its kind must be the one its name says, or nobody could open it. */
async function contentOf(db: CoworkerDb, c: ToolContext, a: Content, name: string): Promise<Buffer> {
  if (a.text !== null) {
    if (!['txt', 'md', 'csv'].includes(ending(name))) throw new NotDoneError('another-kind-of-file: text goes into .txt, .md or .csv only')
    return Buffer.from(a.text, 'utf8')
  }
  const [f] = await attached(db, c, [a.file!])
  const [from, to] = [ending(f!.filename), ending(name)]
  if (from !== to) throw new NotDoneError(`another-kind-of-file: ${from || 'no ending'} does not go into ${to || 'no ending'}`)
  return f!.content
}
const shown = (f: DriveFile): Record<string, unknown> => ({ id: f.id, name: f.name, isFolder: f.isFolder, bytes: f.bytes, changed: f.changed ? stamp(new Date(f.changed)) : '', ...(f.by ? { by: f.by } : {}), folder: f.folder, url: f.url })
const LINES = { id: T, name: T, isFolder: YES, bytes: N, changed: T, folder: maybe(T), url: T }
const listed = (l: Listed): ToolOutcome => listedIn(outside({ files: l.files.map(shown), more: l.more }), 'files', 'file')
const sameFolder = (is: DriveFile, said: { name: string }): DriveFile => { if (is.name !== said.name || !is.isFolder) throw new NotDoneError('changed-meanwhile'); return is }
const same = (is: DriveFile, said: { name: string }): DriveFile => { if (is.name !== said.name) throw new NotDoneError('changed-meanwhile'); if (is.isFolder) throw new NotDoneError('not-a-file'); return is }

export function oneDriveTools({ drive, graph, db, office }: OneDriveTools): ToolDef[] {
  const steady = async (c: ToolContext): Promise<void> => { const use = await graph.use(c); await sameAccount(db, c, use, accountOf(use, 'files')) }
  /** A card never names a file or a folder that was not looked at just now, and it says where it lies and whose account it is. */
  const card = async (c: BeforeContext, look: (() => Promise<DriveFile>) | null, more?: () => Promise<CardNote[]>): Promise<Noted> => {
    try {
      const f = look && await look()
      const use = await graph.use(c)
      const mine = accountNote(accountOf(use, 'files'))
      if (!f) return { notes: [{ kind: 'info', text: 'Place: the top of your own OneDrive' }, mine] }
      const at = await drive.where(c, f)
      const who = await drive.readers(c, f, { account: use.account, library: at.library })
      return { outside: who.outside, notes: [...(who.says ? [{ kind: 'warn' as const, text: who.says }] : []), { kind: 'info', text: `Place: ${at.way}${f.isFolder ? `/${noHidden(f.name)}` : ''}` }, mine, ...(more ? await more() : [])] }
    } catch (e) {
      return { stop: e instanceof NotDoneError ? e.message : 'microsoft-not-answering', notes: [] }
    }
  }
  /** Somebody may have saved a newer one between the card and the yes. */
  const asNow = async (c: GraphWho, a: { file: { id: string; name: string }; now: string }): Promise<DriveFile> => { const f = same(await drive.get(c, a.file.id), a.file); if (f.version !== a.now) throw new NotDoneError('file-changed'); return f }
  /** The words of a file, by the locked box. */
  const words = async (c: ToolContext, f: DriveFile): Promise<{ text: string; notes: string[] }> => {
    const bytes = await drive.bytes(c, f.id)
    const t = typeOf(f.name, bytes)
    if ('why' in t) throw new NotDoneError(['unknown-type', 'locked', 'other-packing'].includes(t.why) ? `not-a-kind-forge-opens: ${t.why}` : t.why)
    if (!hasWords(t.type)) throw new NotDoneError(familyOf(t.type) === 'picture' ? 'a-picture-has-no-text: bring it into the job and look at it there' : 'another-kind-of-file: bring it into the job and unpack it there')
    const r = await office.open({ do: 'read', type: boxOf(t.type), bytes }, c.signal)
    if (!r.ok) throw new NotDoneError(r.why)
    return { text: noHidden(String(r.value.text ?? '')), notes: Array.isArray(r.value.notes) ? r.value.notes.map(String) : [] }
  }
  /** The way back, if Microsoft names the version that was there before. */
  const wayBack = (f: DriveFile, before: string | undefined, now: DriveFile | null): Pick<ToolOutcome, 'undo'> =>
    before && now?.version ? { undo: { tool: 'onedrive', action: 'restore', args: { file: { id: f.id, name: f.name }, version: before, now: now.version }, still: now.version } } : {}
  /** Is it there now, with exactly this content? Office files may be changed a little by SharePoint itself, so another content is "not known". */
  const holds = async (c: LookContext, f: DriveFile | null, content: Buffer, at: string): Promise<ReturnType<typeof appeared>> => {
    await steady(c)
    if (!f || !since(c, at)) return appeared(false, c)
    return (await drive.bytes(c, f.id)).equals(content) ? appeared(true, c) : { happened: 'unknown' }
  }

  return [{
    id: 'onedrive', name: 'OneDrive and SharePoint', about: 'Microsoft OneDrive and SharePoint: find, read, save and change files',
    actions: {
      search: defineAction({
        returns: all({ files: list(LINES), more: YES }), risk: 'R', describe: 'Find files in OneDrive and SharePoint by words in their name or text.',
        args: z.strictObject({ words: z.string().min(1).max(200) }), summary: (a) => `Look in OneDrive and SharePoint for ${a.words}`, run: async (a, c) => listed(await drive.search(c, a.words)),
      }),
      list: defineAction({
        returns: all({ files: list(LINES), more: YES }), risk: 'R', describe: 'What lies in one folder. Null: the top of the person’s own OneDrive. The `folder` of a found file leads to what lies beside it, also in SharePoint.',
        args: z.strictObject({ folder: id.nullable() }), summary: (a) => (a.folder === null ? 'Look in your OneDrive' : 'Look in a folder of OneDrive or SharePoint'), run: async (a, c) => listed(await drive.list(c, a.folder)),
      }),
      read: defineAction({
        returns: all({ id: T, name: T, text: T, next: maybe(N), version: maybe(T) }), risk: 'R', describe: 'Read the text of a file. Long ones come in parts: ask again with `next`. `version` is needed to change it. To work on the file itself, bring it into the job.',
        args: z.strictObject({ file: id, from: z.number().int().min(0).default(0).describe('0 to start') }), summary: () => 'Read a file in OneDrive or SharePoint',
        run: async (a, c) => {
          const f = await drive.get(c, a.file)
          if (f.isFolder) throw new NotDoneError('not-a-file')
          const w = await words(c, f)
          const end = partEnd(w.text, a.from, Math.max(1000, Math.min(PART, (c.shown ?? PART + 900) - 900 - JSON.stringify(w.notes).length)))
          const part = w.text.slice(a.from, end)
          const it = thing({ id: f.id, name: f.name }, 'file')
          return { ...outside({ ...shown(f), version: f.version, text: part, characters: w.text.length, next: end < w.text.length ? end : null, ...(w.notes.length > 0 ? { notes: w.notes } : {}) }), cover: { opened: [w.text.length > 0 ? { ...it, span: { from: Math.min(a.from, w.text.length), to: a.from + part.length, of: w.text.length } } : it], listed: [it] } }
        },
      }),
      bring: defineAction({
        returns: FILE, risk: 'D', describe: 'Bring a file into this job, to work on it. Gives a file id, and the `version` that is needed to put a changed one back.',
        args: z.strictObject({ file: ref }), summary: (a) => `Bring in ${a.file.name}`,
        run: async (a, c) => {
          const f = same(await drive.get(c, a.file.id), a.file)
          const k = await keep(db, c, 'computer', f.name, await drive.bytes(c, f.id))
          if (!k.ok) throw new NotDoneError(['unknown-type', 'locked', 'other-packing'].includes(k.why) ? `not-a-kind-forge-opens: ${k.why}` : k.why)
          return { ...outside({ file: shortName(k.file), name: k.file.name, bytes: k.file.size, version: f.version }), cover: { same: [[f.id, shortName(k.file)]] } }
        },
      }),
      versions: defineAction({
        returns: all({ now: maybe(T), versions: list({ id: T, at: T, by: T, bytes: N }) }), risk: 'R', describe: 'The earlier versions of a file, the newest first: who changed it and when. `now` is needed to put one back.',
        args: z.strictObject({ file: id }), summary: () => 'Look at the versions of a file', run: async (a, c) => outside({ now: (await drive.get(c, a.file)).version, versions: (await drive.versions(c, a.file)).map((v) => ({ ...v, at: v.at ? stamp(new Date(v.at)) : '' })) }),
      }),
      create: defineAction({
        returns: all({ id: T, name: T, url: T, version: maybe(T) }), risk: 'C', longText: true, describe: 'Save a new file: a file of this job, or a text. A name that is there already is never written over.',
        args: z.strictObject({ name: newName, folder: ref.nullable().describe('Null: the top of the person’s own OneDrive'), ...what }).refine(oneOf, 'give a file or a text, not both'),
        place: (a) => a.folder?.id ?? HERE, summary: (a) => `Save "${a.name}" in ${a.folder ? `the folder "${a.folder.name}"` : 'your OneDrive'}`,
        before: (a, c) => card(c, a.folder && (async () => sameFolder(await drive.get(c, a.folder!.id), a.folder!))),
        run: async (a, c) => {
          const content = await contentOf(db, c, a, a.name)
          if (a.folder) sameFolder(await drive.get(c, a.folder.id), a.folder)
          await steady(c)
          const f = await drive.create(c, a.folder?.id ?? null, a.name, content)
          return { ...outside({ id: f?.id ?? '', name: f?.name ?? a.name, url: f?.url ?? '', version: f?.version ?? null }), ...keptAs(HERE, f?.id.split('~')[1]) }
        },
        check: async (a, c) => { const f = await drive.byName(c, a.folder?.id ?? null, a.name); return holds(c, f, await contentOf(db, c, a, a.name), f?.created ?? '') },
      }),
      update: defineAction({
        returns: all({ id: T, name: T, version: maybe(T) }), risk: 'C', longText: true, describe: 'Put a changed file in the place of the old one. Read it or bring it in first and give its `version`: when somebody changed it since, nothing is written. The old version stays at Microsoft.',
        args: z.strictObject({ target: ref, version: z.string().regex(/^[0-9a-f]{12}$/).describe('From reading it or bringing it in'), ...what }).refine(oneOf, 'give a file or a text, not both'),
        place: (a) => a.target.id, summary: (a) => `Change "${a.target.name}" in OneDrive or SharePoint`,
        before: (a, c) => card(c, async () => { const f = same(await drive.get(c, a.target.id), a.target); if (f.version !== a.version) throw new NotDoneError('file-changed'); return f }),
        run: async (a, c) => {
          const content = await contentOf(db, c, a, a.target.name)
          const f = same(await drive.get(c, a.target.id), a.target)
          if (f.version !== a.version) throw new NotDoneError('file-changed')
          // Which version is taken back later. Without that list the change is still good, only without a way back.
          const before = await drive.versions(c, f.id, 1).then((v) => v[0]?.id, () => undefined)
          await steady(c)
          const now = await drive.update(c, f, content)
          return { ...outside({ id: f.id, name: f.name, version: now?.version ?? null }), ...keptAs(HERE, f.id.split('~')[1]), ...wayBack(f, before, now) }
        },
        check: async (a, c) => { const f = await drive.get(c, a.target.id); return holds(c, f, await contentOf(db, c, a, a.target.name), f.changed) },
      }),
      restore: defineAction({
        returns: all({ id: T, name: T }), risk: 'C', describe: 'Put an earlier version of a file back in its place. The one that is there now stays as a version too.',
        args: z.strictObject({ file: ref, version: z.string().regex(/^[\w.-]{1,60}$/).describe('The id, as onedrive.versions lists it'), now: z.string().regex(/^[0-9a-f]{12}$/).describe('`now` from onedrive.versions') }), place: (a) => a.file.id, summary: (a) => `Put back an earlier version of "${a.file.name}"`,
        before: (a, c) => card(c, () => asNow(c, a), async () => {
          const v = (await drive.versions(c, a.file.id)).find((x) => x.id === a.version)
          if (!v) throw new NotDoneError('not-found')
          return [{ kind: 'info', text: `Comes back: the version ${v.at ? `of ${stamp(new Date(v.at))}` : 'without a date'}, by ${noHidden(v.by).slice(0, 80) || 'someone Microsoft does not name'}.` }]
        }),
        run: async (a, c) => { const f = await asNow(c, a); await steady(c); await drive.restore(c, f.id, a.version); return outside({ id: f.id, name: f.name }) },
        changedSince: async (still, a, c) => {
          const now = await drive.get(c, a.file.id).catch((e: unknown) => { if (e instanceof NotDoneError && e.message === 'not-found') return null; throw e })
          return !now ? 'the file is not there any more' : now.version !== still ? 'somebody has changed the file' : null
        },
        check: async (a, c) => {
          await steady(c)
          const all = await drive.versions(c, a.file.id)
          const [top, old] = [all[0], all.find((v) => v.id === a.version)]
          return appeared(top !== undefined && old !== undefined && since(c, top.at) && top.bytes === old.bytes, c)
        },
      }),
    },
  }]
}
