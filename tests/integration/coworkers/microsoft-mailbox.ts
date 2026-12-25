// The mailboxes of the pretend Microsoft, as learn.microsoft.com describes them: drafts that can be changed and sent, a
// search in its own language, pages, attachments, folders and categories.
import { createHash } from 'node:crypto'

import { GRAPH, no, type Answer, type Asked, type PretendMicrosoft } from './microsoft-world'

type Data = Record<string, any>
export interface Letter { id: string; account: string; folder: string; key: number; mark: string | null; data: Data; files: Array<{ id: string; type: string; name: string; contentType: string; bytes: Buffer; isInline: boolean }> }
export const UPLOADS = 'outlook.office.com'
const FOLDERS = ['inbox', 'sentitems', 'drafts', 'archive', 'deleteditems', 'junkemail']
const list = (all: readonly string[]): Data[] => all.map((a) => { const m = /^(.*?)\s*<(.+)>$/.exec(a); return { emailAddress: { name: m?.[1] ?? a, address: m?.[2] ?? a } } })
const inOrder = (a: Letter, b: Letter): number => String(b.data.receivedDateTime).localeCompare(String(a.data.receivedDateTime))
const DRAFT_ONLY = ['subject', 'body', 'toRecipients', 'ccRecipients', 'bccRecipients', 'singleValueExtendedProperties']

export class PretendMailbox {
  readonly letters = new Map<string, Letter>()
  readonly categories: Record<string, string[]> = {}
  readonly uploads = new Map<string, { letter: string; name: string; type: string; size: number; got: Buffer }>()
  /** Mailboxes without an archive folder. */
  readonly noArchive = new Set<string>()
  pageSize = 100
  nextAt = GRAPH
  /** What left the house. The tests judge this. */
  readonly out: Letter[] = []
  private n = 0
  constructor(ms: PretendMicrosoft, private readonly now: () => number) {
    ms.parts.push((r, account) => this.reply(r, account))
    ms.stores.set(UPLOADS, (r) => this.upload(r))
  }
  private at(): string { return `${new Date(this.now()).toISOString().slice(0, 19)}Z` }
  folderId(account: string, folder: string): string { return `F-${createHash('sha256').update(`${account} ${folder}`).digest('hex').slice(0, 20)}` }
  private put(account: string, folder: string, data: Data): Letter {
    const n = ++this.n
    const l: Letter = { id: `AAkALg${String(n).padStart(8, '0')}${'x'.repeat(100)}=`, account, folder, key: 1, mark: null, files: [], data: {
      conversationId: `AAQkAD-talk-${n}=`, conversationIndex: Buffer.alloc(22, n).toString('base64'), subject: '', bodyPreview: '', from: list([account])[0], toRecipients: [], ccRecipients: [], bccRecipients: [], receivedDateTime: this.at(), sentDateTime: this.at(),
      isRead: true, isDraft: false, flag: { flagStatus: 'notFlagged' }, importance: 'normal', categories: [], internetMessageId: `<m${n}@studio.example>`, body: { contentType: 'text', content: '' }, ...data,
    } }
    this.letters.set(l.id, l)
    return l
  }
  /** An email that came in, or stands in another folder. */
  add(account: string, m: { from: string; to?: string[]; cc?: string[]; subject: string; text: string; html?: boolean; at?: string; read?: boolean; talk?: string; answer?: boolean; files?: Array<{ name: string; type?: string; bytes: string | Buffer; inline?: boolean; kind?: 'item' | 'reference' }> }, folder = 'inbox'): Letter {
    const at = m.at ?? this.at()
    const l = this.put(account, folder, { subject: m.subject, bodyPreview: m.text.slice(0, 255), body: { contentType: m.html ? 'html' : 'text', content: m.text }, from: list([m.from])[0], toRecipients: list(m.to ?? [account]), ccRecipients: list(m.cc ?? []), receivedDateTime: at, sentDateTime: at, isRead: m.read ?? true, ...(m.talk ? { conversationId: m.talk } : {}) })
    if (m.answer) l.data.conversationIndex = Buffer.alloc(27, 1).toString('base64')
    for (const f of m.files ?? []) l.files.push({ id: `${l.id}-file-${l.files.length}`, type: `#microsoft.graph.${f.kind ?? 'file'}Attachment`, name: f.name, contentType: f.type ?? 'text/plain', bytes: Buffer.from(f.bytes), isInline: f.inline === true })
    return l
  }

  private show(l: Letter, u: URL): Data {
    const all: Data = { id: l.id, changeKey: `CQ${l.key}`, parentFolderId: this.folderId(l.account, l.folder), hasAttachments: l.files.some((f) => !f.isInline), ...l.data }
    const wanted = u.searchParams.get('$select')?.split(',')
    const out: Data = { '@odata.etag': `W/"CQ${l.key}"`, id: l.id, ...(wanted ? Object.fromEntries(wanted.filter((k) => k in all).map((k) => [k, all[k]])) : all) }
    const mark = /id eq '([^']+)'/.exec(u.searchParams.get('$expand') ?? '')?.[1]
    if (mark && l.mark !== null) out.singleValueExtendedProperties = [{ id: mark, value: l.mark }]
    return out
  }
  /** "from:asha AND received>=2027-01-01", as the search language is described. */
  private found(l: Letter, said: string): boolean {
    const tokens = said.match(/[\w]+(?::|>=|<)"[^"]*"|"[^"]*"|[()]|[^\s()]+/g) ?? []
    let i = 0
    const d = l.data
    const people = (k: string): string => JSON.stringify(d[k]).toLowerCase()
    const word = (t: string): boolean => {
      const m = /^(\w+)(:|>=|<)(.+)$/.exec(t)
      const v = (m?.[3] ?? t).replaceAll('"', '').toLowerCase()
      if (!m) return `${d.subject} ${d.body.content} ${people('from')} ${people('toRecipients')}`.toLowerCase().includes(v)
      if (m[1] === 'received') return m[2] === '<' ? d.receivedDateTime.slice(0, 10) < v : d.receivedDateTime.slice(0, 10) >= v
      const where: Record<string, () => string> = { from: () => people('from'), to: () => people('toRecipients'), cc: () => people('ccRecipients'), bcc: () => people('bccRecipients'), subject: () => d.subject.toLowerCase(), body: () => d.body.content.toLowerCase(), hasAttachments: () => String(l.files.length > 0), attachment: () => l.files.map((f) => f.name).join(' ').toLowerCase() }
      if (!where[m[1]!]) throw new Error(`the search language has no ${m[1]}`)
      return where[m[1]!]!().includes(v)
    }
    const one = (): boolean => { const t = tokens[i++]!; if (t === 'NOT') return !one(); if (t === '(') { const x = or(); i++; return x } return word(t) }
    const and = (): boolean => { let x = one(); while (tokens[i] === 'AND') { i++; const y = one(); x = x && y } return x }
    const or = (): boolean => { let x = and(); while (tokens[i] === 'OR') { i++; const y = and(); x = x || y } return x }
    return or()
  }
  private filtered(l: Letter, f: string): boolean {
    return f.split(' and ').every((c) => {
      const m = /^(\S+) (eq|ge) (?:'((?:[^']|'')*)'|(\S+))$/.exec(c)
      if (!m) throw new Error(`a filter nobody described: ${c}`)
      const is = String(m[1] === 'from/emailAddress/address' ? l.data.from.emailAddress.address : l.data[m[1]!])
      const v = (m[3] ?? m[4]!).replaceAll("''", "'")
      return m[2] === 'eq' ? is.toLowerCase() === v.toLowerCase() : Date.parse(is) >= Date.parse(v)
    })
  }
  private many(r: Asked, account: string, folder: string | null): Answer {
    const q = r.url.searchParams
    const [search, filter, order] = [q.get('$search'), q.get('$filter'), q.get('$orderby')]
    if (search !== null && (order !== null || filter !== null)) return no(400, 'SearchWithOrderBy')
    if (search !== null && !/^"(?:[^"\\]|\\.)*"$/.test(search)) return no(400, 'BadRequest')
    // What is sorted by must stand first in the filter: learn.microsoft.com/graph/api/user-list-messages
    if (filter && order && !filter.startsWith(order.split(' ')[0]!)) return no(400, 'InefficientFilter')
    const all = [...this.letters.values()].filter((l) => l.account === account && (folder ? l.folder === folder : true)).filter((l) => (filter ? this.filtered(l, filter) : true)).filter((l) => (search ? this.found(l, search.slice(1, -1).replace(/\\(.)/g, '$1')) : true)).reverse().sort(inOrder)
    const [size, skip] = [Math.min(Number(q.get('$top') ?? 10), this.pageSize), Number(q.get('$skiptoken') ?? 0)]
    const next = new URL(r.url)
    next.searchParams.set('$skiptoken', String(skip + size))
    return { status: 200, body: { value: all.slice(skip, skip + size).map((l) => this.show(l, r.url)), ...(all.length > skip + size ? { '@odata.nextLink': `${this.nextAt}${next.pathname}${next.search}` } : {}) } }
  }

  private reply(r: Asked, account: string): Answer | null {
    const p = r.path.replace('/v1.0', '')
    if (p === '/me/outlook/masterCategories') return { status: 200, body: { value: (this.categories[account] ?? []).map((displayName) => ({ displayName })) } }
    const f = /^\/me\/mailFolders\/([^/]+)(\/messages)?$/.exec(p)
    if (f) { const at = f[1]!.toLowerCase(); return !FOLDERS.includes(at) || (at === 'archive' && this.noArchive.has(account)) ? no(404, 'ErrorItemNotFound') : f[2] ? this.many(r, account, at) : { status: 200, body: { id: this.folderId(account, at) } } }
    if (p === '/me/messages') return r.method === 'GET' ? this.many(r, account, null) : { status: 201, body: this.show(this.change(this.put(account, 'drafts', { isDraft: true }), r.json()), new URL(GRAPH)) }
    const m = /^\/me\/messages\/([^/]+)(\/.*)?$/.exec(p)
    if (!m) return null
    const l = this.letters.get(m[1]!)
    if (!l || l.account !== account || l.folder === 'gone') return no(404, 'ErrorItemNotFound')
    return this.one(r, l, m[2] ?? '')
  }
  private change(l: Letter, b: Data): Letter {
    const { singleValueExtendedProperties: own, ...rest } = b
    Object.assign(l.data, rest, rest.body ? { bodyPreview: String(rest.body.content).slice(0, 255) } : {})
    if (own) l.mark = own[0].value
    l.key++
    return l
  }
  private one(r: Asked, l: Letter, rest: string): Answer {
    if (rest === '' && r.method === 'GET') return { status: 200, body: this.show(l, r.url) }
    if (rest === '' && r.method === 'DELETE') { l.folder = 'gone'; return { status: 204 } }
    if (rest === '' && r.method === 'PATCH') {
      if (!l.data.isDraft && Object.keys(r.json()).some((k) => DRAFT_ONLY.includes(k))) return no(400, 'ErrorInvalidPropertySet')
      return { status: 200, body: this.show(this.change(l, r.json()), new URL(GRAPH)) }
    }
    if (rest === '/createReply') {
      const d = l.data
      const x = this.put(l.account, 'drafts', { isDraft: true, subject: /^re:/i.test(d.subject) ? d.subject : `Re: ${d.subject}`, toRecipients: [d.from], conversationId: d.conversationId, conversationIndex: Buffer.concat([Buffer.from(d.conversationIndex, 'base64'), Buffer.alloc(5, 1)]).toString('base64'), body: { contentType: 'html', content: '<hr>the email before' } })
      return { status: 201, body: this.show(x, new URL(GRAPH)) }
    }
    if (rest === '/send') {
      if (!l.data.isDraft) return no(400, 'ErrorInvalidOperation')
      Object.assign(l.data, { isDraft: false, sentDateTime: this.at(), receivedDateTime: this.at() })
      l.folder = 'sentitems'
      this.out.push(l)
      return { status: 202 }
    }
    if (rest === '/move') { const to = r.json().destinationId as string; if (to === 'archive' && this.noArchive.has(l.account)) return no(404, 'ErrorItemNotFound'); l.folder = to; l.key++; return { status: 201, body: this.show(l, new URL(GRAPH)) } }
    if (rest === '/attachments' && r.method === 'GET') return { status: 200, body: { value: l.files.map((f) => ({ '@odata.type': f.type, id: f.id, name: f.name, contentType: f.contentType, size: f.bytes.length, isInline: f.isInline })) } }
    if (rest === '/attachments') {
      if (r.bytes.length > 4_200_000) return no(413, 'RequestEntityTooLarge')
      const b = r.json() as Data
      return this.attach(l, b.name, b.contentType, Buffer.from(b.contentBytes, 'base64'))
    }
    if (rest === '/attachments/createUploadSession') {
      const a = (r.json() as Data).AttachmentItem
      const key = `up${++this.n}`
      this.uploads.set(key, { letter: l.id, name: a.name, type: a.contentType, size: a.size, got: Buffer.alloc(0) })
      return { status: 201, body: { uploadUrl: `https://${UPLOADS}/api/v2.0/upload/${key}?authtoken=short-lived`, nextExpectedRanges: ['0-'] } }
    }
    const f = /^\/attachments\/([^/]+)(\/\$value)?$/.exec(rest)
    const is = l.files.find((x) => x.id === f?.[1])
    if (!f || !is) return no(404, 'ErrorItemNotFound')
    if (r.method === 'DELETE') { l.files.splice(l.files.indexOf(is), 1); l.key++; return { status: 204 } }
    return is.type.includes('reference') ? no(400, 'ErrorUnsupported') : { status: 200, body: is.bytes }
  }
  private attach(l: Letter, name: string, contentType: string, bytes: Buffer): Answer {
    l.files.push({ id: `${l.id}-file-${++this.n}`, type: '#microsoft.graph.fileAttachment', name, contentType, bytes, isInline: false })
    l.key++
    return { status: 201, body: { id: l.files.at(-1)!.id, name } }
  }
  private upload(r: Asked): Answer {
    const u = this.uploads.get(r.path.split('/').at(-1)!)
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.headers['content-range'] ?? '')
    if (!u || !m || Number(m[1]) !== u.got.length || Number(m[3]) !== u.size) return no(416, 'InvalidRange')
    u.got = Buffer.concat([u.got, r.bytes])
    if (u.got.length < u.size) return { status: 200, body: { nextExpectedRanges: [String(u.got.length)] } }
    this.attach(this.letters.get(u.letter)!, u.name, u.type, u.got)
    return { status: 201 }
  }
}
