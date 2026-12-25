/** Files in OneDrive and SharePoint, through the one door to Microsoft Graph. A file is known by its drive and its own number together. */
import { createHash } from 'node:crypto'

import { GraphNo, records, seg, text, within, type Graph, type GraphWho } from './graph'
import { MAX_FILE } from './file-kinds'
import { noHidden } from './letters'
import { readersOf, UNKNOWN, type Readers } from './onedrive-readers'
import { NotDoneError } from './tools'

const PART = 'files'
const FIELDS = 'id,name,size,cTag,file,folder,parentReference,createdDateTime,lastModifiedDateTime,lastModifiedBy,webUrl,shared'
export interface DriveFile {
  id: string; name: string; isFolder: boolean; bytes: number; changed: string; by: string; created: string; url: string
  /** The folder it lies in, to list the rest of it. */
  folder: string | null
  /** Another content has another mark. Short, so that it can be copied without a mistake. */
  version: string | null
  cTag: string | null
  /** Microsoft marks it as shared with others. */
  shared: boolean
  /** The folders above it inside its drive, such as "/Reports/2027". */
  above: string
}
export interface Version { id: string; at: string; by: string; bytes: number }
export interface Listed { files: DriveFile[]; more: boolean }

/** drive~item */
export const FILE_ID = /^[A-Za-z0-9!_.-]{1,200}~[A-Za-z0-9!_.-]{1,200}$/
const place = (id: string): string => {
  if (!FILE_ID.test(id)) throw new NotDoneError('not-found')
  const [drive, item] = id.split('~') as [string, string]
  return `/drives/${seg(drive)}/items/${seg(item)}`
}
export const markOfContent = (cTag: string | null): string | null => (cTag ? createHash('sha256').update(cTag).digest('hex').slice(0, 12) : null)

/** Names in it stand percent-encoded: learn.microsoft.com/graph/api/resources/itemreference */
const plainPath = (p: string): string => { try { return noHidden(decodeURIComponent(p)) } catch { return noHidden(p) } }

function fileOf(r: Record<string, unknown>): DriveFile | null {
  const parent = within(r.parentReference)
  const [drive, item, folder] = [text(parent.driveId), text(r.id), text(parent.id)]
  if (!FILE_ID.test(`${drive}~${item}`)) return null
  const cTag = text(r.cTag) || null
  return {
    id: `${drive}~${item}`, name: text(r.name), isFolder: r.folder !== undefined, bytes: typeof r.size === 'number' ? r.size : 0, changed: text(r.lastModifiedDateTime), created: text(r.createdDateTime),
    by: text(within(within(r.lastModifiedBy).user).displayName), url: text(r.webUrl), folder: FILE_ID.test(`${drive}~${folder}`) ? `${drive}~${folder}` : null, version: markOfContent(cTag), cTag, shared: r.shared !== undefined && r.shared !== null, above: plainPath(text(parent.path).replace(/^.*?root:/, '')),
  }
}
const filesOf = (rows: ReadonlyArray<Record<string, unknown>>): DriveFile[] => rows.map(fileOf).filter((f) => f !== null)
/** "Changed" and "the name is taken" are the same number at Microsoft's side; what it means follows from what was asked. */
const saying = (as: Partial<Record<409 | 412, string>>) => (e: unknown): never => {
  const why = e instanceof GraphNo ? as[e.status as 409 | 412] : undefined
  throw why ? new NotDoneError(why) : e
}

export function oneDrive(g: Graph) {
  const get = async (w: GraphWho, id: string): Promise<DriveFile> => {
    const f = fileOf((await g.ask(w, PART, { path: place(id), query: { $select: FIELDS } })).body)
    if (!f) throw new NotDoneError('not-found')
    return f
  }
  const session = async (w: GraphWho, path: string, item: Record<string, unknown>, content: Buffer, ifMatch: string | null): Promise<DriveFile | null> => {
    if (content.length === 0) throw new NotDoneError('empty')
    const s = await g.ask(w, PART, { method: 'POST', path: `${path}/createUploadSession`, body: { item }, headers: ifMatch ? { 'if-match': ifMatch } : {}, onlyAsks: true })
    return fileOf(await g.put(w, s.body.uploadUrl, content, 'file'))
  }
  const inFolder = (folder: string | null, name: string): string => (folder === null ? `/me/drive/root:/${seg(name)}:` : `${place(folder)}:/${seg(name)}:`)
  return {
    get,
    /** Two sites may have a library and a file of the same name, so the card shows the whole way: learn.microsoft.com/graph/api/drive-get */
    async where(w: GraphWho, f: DriveFile): Promise<{ way: string; library: boolean }> {
      const { body } = await g.ask(w, PART, { path: `/drives/${seg(f.id.split('~')[0]!)}`, query: { $select: 'id,name,webUrl,driveType' } })
      const url = URL.canParse(text(body.webUrl)) ? new URL(text(body.webUrl)) : null
      const drive = url ? `${url.hostname}${plainPath(url.pathname).replace(/\/$/, '')}` : noHidden(text(body.name)) || 'a drive without a name'
      const way = `${drive}${f.above}`.replace(/\s+/g, ' ')
      return { way: way.length > 300 ? `${way.slice(0, 150)} … ${way.slice(-145)}` : way, library: text(body.driveType) !== 'business' }
    },
    async readers(w: GraphWho, f: DriveFile, at: { account: string | null; library: boolean }): Promise<Readers> {
      const r = await g.pages(w, PART, { path: `${place(f.id)}/permissions` }, 200).catch((e: unknown) => { if (e instanceof GraphNo && e.status === 403) return null; throw e })
      return r === null ? UNKNOWN : readersOf(r.value, { ...at, shared: f.shared, more: r.more })
    },
    /** learn.microsoft.com/graph/api/search-query and /graph/search-concept-files: everything this person may see, also in SharePoint. */
    async search(w: GraphWho, words: string, most = 25): Promise<Listed> {
      const r = await g.ask(w, PART, { method: 'POST', path: '/search/query', onlyAsks: true, body: { requests: [{ entityTypes: ['driveItem'], query: { queryString: words }, from: 0, size: most }] } })
      const found = records(r.body.value).flatMap((v) => records(v.hitsContainers))
      return { files: filesOf(found.flatMap((c) => records(c.hits)).map((h) => within(h.resource))).slice(0, most), more: found.some((c) => c.moreResultsAvailable === true) }
    },
    /** `folder` null: the person's own OneDrive. learn.microsoft.com/graph/api/driveitem-list-children */
    async list(w: GraphWho, folder: string | null, most = 200): Promise<Listed> {
      const r = await g.pages(w, PART, { path: folder === null ? '/me/drive/root/children' : `${place(folder)}/children`, query: { $select: FIELDS, $top: '100' } }, most)
      return { files: filesOf(r.value), more: r.more }
    },
    bytes: (w: GraphWho, id: string): Promise<Buffer> => g.bytes(w, PART, `${place(id)}/content`, MAX_FILE),
    /** The newest first. learn.microsoft.com/graph/api/driveitem-list-versions */
    async versions(w: GraphWho, id: string, most = 50): Promise<Version[]> {
      const r = await g.pages(w, PART, { path: `${place(id)}/versions` }, most)
      return r.value.map((v) => ({ id: text(v.id), at: text(v.lastModifiedDateTime), by: text(within(within(v.lastModifiedBy).user).displayName), bytes: typeof v.size === 'number' ? v.size : 0 })).filter((v) => /^[\w.-]{1,60}$/.test(v.id))
    },
    /** A new file only: a name that is there already is never written over. */
    create: (w: GraphWho, folder: string | null, name: string, content: Buffer): Promise<DriveFile | null> =>
      session(w, inFolder(folder, name), { '@microsoft.graph.conflictBehavior': 'fail' }, content, null).catch(saying({ 409: 'name-is-taken' })),
    /** Written only when the content is still the one that was read: Microsoft compares it itself, in the same moment. */
    update: (w: GraphWho, f: DriveFile, content: Buffer): Promise<DriveFile | null> => {
      if (!f.cTag) throw new NotDoneError('microsoft-said-no')
      return session(w, place(f.id), { '@microsoft.graph.conflictBehavior': 'replace' }, content, f.cTag).catch(saying({ 409: 'file-changed', 412: 'file-changed' }))
    },
    /** Null: there is none. */
    byName: (w: GraphWho, folder: string | null, name: string): Promise<DriveFile | null> =>
      g.ask(w, PART, { path: inFolder(folder, name).slice(0, -1), query: { $select: FIELDS } }).then((r) => fileOf(r.body), (e: unknown) => { if (e instanceof GraphNo && e.status === 404) return null; throw e }),
    /** Makes a new version out of the old one; all versions stay. learn.microsoft.com/graph/api/driveitemversion-restore */
    async restore(w: GraphWho, id: string, version: string): Promise<void> {
      await g.ask(w, PART, { method: 'POST', path: `${place(id)}/versions/${seg(version)}/restoreVersion` })
    },
  }
}
export type OneDrive = ReturnType<typeof oneDrive>
