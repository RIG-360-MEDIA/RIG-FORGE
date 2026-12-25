// The files of the pretend Microsoft: OneDrive and one SharePoint site, with versions, pages, upload sessions and the
// answers learn.microsoft.com describes for them.
import { no, type Answer, type Asked, type PretendMicrosoft } from './microsoft-world'
import { GRAPH } from './microsoft-world'

export interface Item { id: string; drive: string; parent: string; name: string; folder: boolean; versions: Array<{ id: string; bytes: Buffer; at: string; by: string }>; made: string; tag: number }
interface Session { drive: string; item: string | null; parent: string; name: string; behaviour: string; ifMatch: string | null; got: Buffer; size: number | null }
export const STORE = 'studio.sharepoint.com'

export class PretendDrive {
  readonly items = new Map<string, Item>()
  /** Which account sees which drive. */
  readonly sees: Record<string, string[]> = { 'asha@studio.example': ['b!asha', 'b!site'], 'ravi@studio.example': ['b!ravi', 'b!site'] }
  readonly own: Record<string, string> = { 'asha@studio.example': 'b!asha', 'ravi@studio.example': 'b!ravi' }
  readonly sessions = new Map<string, Session>()
  pageSize = 100
  /** Where it says the next page and the content are. A test may turn it into a bad one. */
  nextAt = GRAPH
  contentAt = `https://${STORE}`
  /** SharePoint may write its own things into an Office file right after it was saved. */
  touches = false
  /** Rights given on an item, in Microsoft's own shape. What lies below has them too. */
  readonly rights = new Map<string, Array<Record<string, unknown>>>()
  private n = 0
  constructor(ms: PretendMicrosoft, private readonly now: () => number) {
    for (const drive of ['b!asha', 'b!ravi', 'b!site']) this.items.set(`${drive}~root`, { id: 'root', drive, parent: '', name: 'root', folder: true, versions: [], made: this.at(), tag: 1 })
    ms.parts.push((r, account) => this.reply(r, account))
    ms.stores.set(STORE, (r) => this.store(r))
  }
  private at(): string { return new Date(this.now()).toISOString() }
  key(i: Item): string { return `${i.drive}~${i.id}` }
  add(drive: string, name: string, content: string | Buffer | null, parent = 'root'): string {
    const i: Item = { id: `01ITEM${++this.n}`, drive, parent, name, folder: content === null, versions: content === null ? [] : [{ id: '1.0', bytes: Buffer.from(content), at: this.at(), by: 'Meera' }], made: this.at(), tag: 1 }
    this.items.set(this.key(i), i)
    return this.key(i)
  }
  write(key: string, content: string | Buffer, by = 'Meera'): void {
    const i = this.items.get(key)!
    i.versions.unshift({ id: `${i.versions.length + 1}.0`, bytes: Buffer.from(content), at: this.at(), by })
    i.tag += 1
  }
  text(key: string): string { return this.items.get(key)!.versions[0]!.bytes.toString('utf8') }
  named(name: string): Item[] { return [...this.items.values()].filter((i) => i.name === name) }

  private shape(i: Item): Record<string, unknown> {
    const top = i.versions[0]
    return { id: i.id, name: i.name, size: top?.bytes.length ?? 0, eTag: `"{${i.id}},${i.tag + 100}"`, ...(i.folder ? { folder: { childCount: 1 } } : { file: { mimeType: 'x' }, cTag: `"c:{${i.id}},${i.tag}"` }), ...(this.rights.has(this.key(i)) ? { shared: { scope: 'users' } } : {}), parentReference: { driveId: i.drive, id: i.parent, path: `/drives/${i.drive}/root:${this.way(i)}` }, createdDateTime: i.made, lastModifiedDateTime: top?.at ?? i.made, lastModifiedBy: { user: { displayName: top?.by ?? '' } }, webUrl: `https://${STORE}/${encodeURIComponent(i.name)}` }
  }
  /** Who does not own the item is only shown their own right: learn.microsoft.com/graph/api/driveitem-list-permissions */
  private allRights(i: Item, account: string): Array<Record<string, unknown>> {
    const as = (a: string, roles: string[]): Record<string, unknown> => ({ id: a, roles, grantedToV2: { user: { displayName: a.split('@')[0] }, siteUser: { displayName: a.split('@')[0], loginName: `i:0#.f|membership|${a}` } } })
    const given: Array<Record<string, unknown>> = []
    for (let at: Item | undefined = i; at; at = this.items.get(`${at.drive}~${at.parent}`)) given.push(...(this.rights.get(this.key(at)) ?? []))
    if (i.drive === 'b!site') return [{ id: 'm', roles: ['write'], grantedToV2: { siteGroup: { displayName: 'Baner Members', loginName: 'Baner Members' } } }, ...given]
    return this.own[account] === i.drive ? [as(account, ['owner']), ...given] : [as(account, ['write'])]
  }
  private way(i: Item): string { const p = this.items.get(`${i.drive}~${i.parent}`); return !p || p.id === 'root' ? '' : `${this.way(p)}/${encodeURIComponent(p.name)}` }
  private child(drive: string, parent: string, name: string): Item | undefined { return [...this.items.values()].find((i) => i.drive === drive && i.parent === parent && i.name.toLowerCase() === name.toLowerCase()) }

  private reply(r: Asked, account: string): Answer | null {
    const [mine, sees] = [this.own[account] ?? '', this.sees[account] ?? []]
    if (r.path === '/v1.0/search/query' && r.method === 'POST') {
      const q = (r.json().requests as Array<{ query: { queryString: string }; size: number }>)[0]!
      const hits = [...this.items.values()].filter((i) => i.id !== 'root' && sees.includes(i.drive) && (i.name + (i.versions[0]?.bytes.toString('utf8') ?? '')).toLowerCase().includes(q.query.queryString.toLowerCase()))
      return { status: 200, body: { value: [{ searchTerms: [], hitsContainers: [{ total: hits.length, moreResultsAvailable: hits.length > q.size, ...(hits.length > 0 ? { hits: hits.slice(0, q.size).map((i, n) => ({ hitId: i.id, rank: n + 1, summary: 'x', resource: { '@odata.type': '#microsoft.graph.driveItem', ...this.shape(i) } })) } : {}) }] }] } }
    }
    const lib = /^\/v1\.0\/drives\/([^/]+)$/.exec(r.path)
    if (lib) return sees.includes(lib[1]!) ? { status: 200, body: { id: lib[1], name: 'Documents', driveType: lib[1] === 'b!site' ? 'documentLibrary' : 'business', webUrl: `https://${STORE}/${lib[1] === 'b!site' ? 'sites/Baner/Shared%20Documents' : `personal/${lib[1]!.slice(2)}/Documents`}` } } : no(404, 'itemNotFound')
    const path = r.path.replace('/v1.0/me/drive/root', `/v1.0/drives/${mine}/items/root`)
    const m = /^\/v1\.0\/drives\/([^/]+)\/items\/([^/:]+)(?::\/([^/:]+):?)?(?:\/(.*))?$/.exec(path)
    if (!m) return null
    const [, drive, item, name, rest] = m as unknown as [string, string, string, string | undefined, string | undefined]
    const at = sees.includes(drive) ? this.items.get(`${drive}~${item}`) : undefined
    if (!at) return no(404, 'itemNotFound')
    const i = name === undefined ? at : this.child(drive, item, name)
    if (rest === 'createUploadSession' && r.method === 'POST') return this.begin(r, drive, name === undefined ? at.parent : item, name ?? at.name, i)
    if (!i) return no(404, 'itemNotFound')
    if (r.method === 'GET' && rest === undefined) return { status: 200, body: this.shape(i) }
    if (r.method === 'GET' && rest === 'permissions') return { status: 200, body: { value: this.allRights(i, account) } }
    if (r.method === 'GET' && rest === 'children') return this.children(r, i)
    if (r.method === 'GET' && rest === 'content') return i.folder ? no(400, 'invalidRequest') : { status: 302, headers: { location: `${this.contentAt}/download/${encodeURIComponent(this.key(i))}?tempauth=short` } }
    if (r.method === 'GET' && rest === 'versions') return { status: 200, body: { value: i.versions.map((v) => ({ id: v.id, lastModifiedDateTime: v.at, lastModifiedBy: { user: { displayName: v.by } }, size: v.bytes.length })) } }
    const old = /^versions\/([^/]+)\/restoreVersion$/.exec(rest ?? '')
    if (old && r.method === 'POST') { const v = i.versions.find((x) => x.id === old[1]); if (!v) return no(404, 'itemNotFound'); this.write(this.key(i), v.bytes, 'Asha'); return { status: 204 } }
    return no(400, 'invalidRequest')
  }

  private children(r: Asked, i: Item): Answer {
    const from = Number(r.url.searchParams.get('$skiptoken') ?? 0)
    const all = [...this.items.values()].filter((x) => x.drive === i.drive && x.parent === i.id)
    const here = all.slice(from, from + this.pageSize)
    return { status: 200, body: { value: here.map((x) => this.shape(x)), ...(from + this.pageSize < all.length ? { '@odata.nextLink': `${this.nextAt}${r.url.pathname}?$skiptoken=${from + this.pageSize}` } : {}) } }
  }

  private begin(r: Asked, drive: string, parent: string, name: string, i: Item | undefined): Answer {
    const item = (r.json().item ?? {}) as Record<string, string>
    const ifMatch = r.headers['if-match'] ?? null
    if (i && ifMatch && ![this.shape(i).eTag, this.shape(i).cTag].includes(ifMatch)) return no(412, 'resourceModified')
    const id = `s${++this.n}`
    this.sessions.set(id, { drive, parent, name, item: i ? this.key(i) : null, behaviour: item['@microsoft.graph.conflictBehavior'] ?? 'fail', ifMatch, got: Buffer.alloc(0), size: null })
    return { status: 200, body: { uploadUrl: `${this.contentAt}/upload/${id}?tempauth=short`, expirationDateTime: this.at() } }
  }

  /** Downloads and pieces of uploads. No key belongs here. */
  private store(r: Asked): Answer {
    const down = /^\/download\/(.+)$/.exec(r.path)
    if (down) { const i = this.items.get(down[1]!); return i ? { status: 200, body: i.versions[0]!.bytes } : { status: 404 } }
    const s = this.sessions.get(/^\/upload\/(\w+)$/.exec(r.path)?.[1] ?? '')
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.headers['content-range'] ?? '')
    if (!s || r.method !== 'PUT') return no(404, 'itemNotFound')
    if (!range || Number(range[1]) !== s.got.length || Number(range[2]) - Number(range[1]) + 1 !== r.bytes.length) return no(416, 'invalidRange')
    const end = Number(range[2]) + 1 === Number(range[3])
    if (!end && r.bytes.length % 327_680 !== 0) return no(400, 'invalidRequest', 'Every piece but the last is a multiple of 320 KiB.')
    s.got = Buffer.concat([s.got, r.bytes])
    if (!end) return { status: 202, body: { nextExpectedRanges: [`${s.got.length}-`] } }
    const now = s.item ? this.items.get(s.item) : this.child(s.drive, s.parent, s.name)
    if (now && s.behaviour === 'fail') return no(409, 'nameAlreadyExists')
    if (now && s.ifMatch && ![this.shape(now).eTag, this.shape(now).cTag].includes(s.ifMatch)) return no(412, 'resourceModified')
    const key = now ? this.key(now) : this.add(s.drive, s.name, s.got, s.parent)
    if (now) this.write(key, s.got, 'Asha')
    const said = this.shape(this.items.get(key)!)
    if (this.touches) this.write(key, Buffer.concat([s.got, Buffer.from(' ')]), 'SharePoint')
    return { status: now ? 200 : 201, body: said }
  }
}
