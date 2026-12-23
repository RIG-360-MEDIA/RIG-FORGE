/**
 * A pretend Gmail on this PC. The real Google library talks to it, so what goes over the line is tested too: emails come
 * and go as raw MIME, with threads, labels, drafts, permissions that are missing, and answers that get lost on the way.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import { google } from 'googleapis'

import { mailDoor, plainFault, SENT_WORDS, type MailDoor, type MailWho } from '../../../lib/coworkers/google-mail'

export interface Part { partId: string; mimeType: string; filename: string; headers: Array<{ name: string; value: string }>; body: { size: number; data?: string; attachmentId?: string }; parts?: Part[]; bytes?: Buffer }
export interface Kept { id: string; threadId: string; labelIds: string[]; at: number; raw: Buffer; payload: Part }

function splitTop(raw: Buffer): { top: string; body: Buffer } {
  const text = raw.toString('latin1')
  const m = /\r?\n\r?\n/.exec(text)
  return m ? { top: text.slice(0, m.index), body: raw.subarray(m.index + m[0].length) } : { top: text, body: Buffer.alloc(0) }
}
function unfold(top: string): Array<{ name: string; value: string }> {
  return Buffer.from(top, 'latin1').toString('utf8').replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).flatMap((l) => { const at = l.indexOf(':'); return at > 0 ? [{ name: l.slice(0, at), value: l.slice(at + 1).trim() }] : [] })
}
const value = (h: Part['headers'], name: string): string => h.find((x) => x.name.toLowerCase() === name.toLowerCase())?.value ?? ''
const option = (v: string, name: string): string => {
  const star = new RegExp(`${name}\\*=UTF-8''([^;\\s]+)`, 'i').exec(v)
  return star ? decodeURIComponent(star[1]!) : new RegExp(`(?:^|[;\\s])${name}="?([^";]+)`, 'i').exec(v)?.[1] ?? ''
}
let numbers = 0
/** Raw MIME into the shape Gmail answers with. */
export function parse(raw: Buffer, partId = ''): Part {
  const { top, body } = splitTop(raw)
  const headers = unfold(top)
  const type = value(headers, 'Content-Type') || 'text/plain'
  const mimeType = type.split(';')[0]!.trim().toLowerCase()
  const place = value(headers, 'Content-Disposition')
  const filename = option(place, 'filename') || option(type, 'name')
  const part: Part = { partId, mimeType, filename, headers, body: { size: 0 } }
  const child = (i: number): string => (partId === '' ? `${i}` : `${partId}.${i}`)
  if (mimeType.startsWith('multipart/')) {
    const mark = option(type, 'boundary')
    const text = body.toString('latin1')
    const pieces = text.split(new RegExp(`(?:^|\\r?\\n)--${mark.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?[ \\t]*(?:\\r?\\n|$)`)).slice(1, -1)
    return { ...part, filename: '', parts: pieces.map((p, i) => parse(Buffer.from(p, 'latin1'), child(i))) }
  }
  const how = value(headers, 'Content-Transfer-Encoding').toLowerCase()
  const bytes = how === 'base64' ? Buffer.from(body.toString('latin1'), 'base64') : how === 'quoted-printable' ? Buffer.from(body.toString('latin1').replace(/=\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_m, x: string) => String.fromCharCode(parseInt(x, 16))), 'latin1') : body
  const apart = filename !== '' || !mimeType.startsWith('text/')
  return {
    ...part, bytes, body: apart ? { size: bytes.length, attachmentId: 'new-each-time' } : { size: bytes.length, data: bytes.toString('base64url') },
    ...(mimeType === 'message/rfc822' ? { parts: [parse(bytes, child(0))] } : {}),
  }
}
const all = (p: Part): Part[] => [p, ...(p.parts ?? []).flatMap(all)]
const decoded = (v: string): string => v.replace(/\?=\s+=\?/g, '?==?').replace(/=\?UTF-8\?B\?([^?]*)\?=/gi, (_m, b: string) => Buffer.from(b, 'base64').toString('utf8'))

export type Scope = 'metadata' | 'modify' | 'send'
export class PretendGmail {
  readonly own = 'asha@studio.example'
  scopes: Scope[] = ['modify', 'send']
  mails: Kept[] = []
  drafts: Array<{ id: string; mail: Kept }> = []
  labels: Array<{ id: string; name: string; type: 'system' | 'user' }> = ['INBOX', 'SENT', 'DRAFT', 'UNREAD', 'STARRED', 'IMPORTANT', 'TRASH', 'SPAM'].map((id) => ({ id, name: id, type: 'system' as const }))
  /** Every request, for tests that look at what was really asked. */
  asked: string[] = []
  /** Paths whose next answer gets lost after the work was done. */
  lose: RegExp[] = []
  /** Answers with this fault instead. */
  fail: Array<{ path: RegExp; status: number; reason?: string }> = []
  /** Real Gmail puts its own Message-ID on what it sends. */
  now = Date.parse('2027-01-15T04:30:00Z')
  private server: Server | null = null
  private n = 0

  /** Puts an email into the mailbox. */
  put(raw: string | Buffer, o: { labels?: string[]; thread?: string; at?: number } = {}): Kept {
    const id = `m${++this.n}`
    const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw.replace(/\r?\n/g, '\r\n'), 'utf8')
    const kept: Kept = { id, threadId: o.thread ?? `t-${id}`, labelIds: o.labels ?? ['INBOX', 'UNREAD'], at: o.at ?? (this.now += 60_000), raw: bytes, payload: parse(bytes) }
    this.mails.push(kept)
    return kept
  }

  /** One server, however many doors: a second one left open would keep the test from ending. */
  async start(): Promise<string> {
    const at = (): string => `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}/`
    if (this.server) return at()
    this.server = createServer((q, s) => { void this.answer(q, s) })
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r))
    return at()
  }
  async stop(): Promise<void> { this.server?.closeAllConnections(); await new Promise((r) => (this.server ? this.server.close(r) : r(null))) }

  /** The mail part of the real door, with Google's library and the real mapping of faults, pointed at this server. */
  async door(whole = true): Promise<MailDoor> {
    const rootUrl = await this.start()
    const auth = new google.auth.OAuth2()
    auth.setCredentials({ access_token: 'pretend' })
    /** Google's library sends long emails to Google's own address whatever it was told. Here nothing may leave this machine. */
    const adapter = async (o: { url: URL }, go: (o: { url: URL }) => Promise<unknown>): Promise<unknown> => {
      const url = new URL(o.url)
      if (url.origin === 'https://gmail.googleapis.com' && url.pathname.startsWith('/upload/')) return go({ ...o, url: new URL(`${url.pathname}${url.search}`, rootUrl) })
      if (url.origin !== new URL(rootUrl).origin) throw new Error(`a test wanted to reach ${url.host}`)
      return go(o)
    }
    const d = mailDoor(async (_w: MailWho, fn) => { try { return await fn(google.gmail({ version: 'v1', auth, rootUrl, adapter: adapter as never })) } catch (e) { throw plainFault(e) } }, whole)
    return { ...d, search: (w, words, most) => (words === SENT_WORDS ? d.sent(w) : d.search(w, words, most)) }
  }

  private view(m: Kept, format: string, only: string[]): unknown {
    const strip = (p: Part): unknown => { const { bytes: _bytes, parts, ...rest } = p; return { ...rest, ...(rest.body.attachmentId ? { body: { ...rest.body, attachmentId: `a${++numbers}-${m.id}-${p.partId || '0'}` } } : {}), ...(parts ? { parts: parts.map(strip) } : {}) } }
    const text = all(m.payload).find((p) => p.mimeType.startsWith('text/') && p.bytes && p.filename === '')?.bytes?.toString('utf8') ?? ''
    const base = { id: m.id, threadId: m.threadId, labelIds: m.labelIds, snippet: text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180).replace(/&/g, '&amp;').replace(/'/g, '&#39;'), internalDate: String(m.at) }
    if (format === 'minimal') return base
    const headers = m.payload.headers.filter((h) => only.length === 0 || only.some((o) => o.toLowerCase() === h.name.toLowerCase()))
    return format === 'metadata' ? { ...base, payload: { mimeType: m.payload.mimeType, headers } } : { ...base, payload: strip(m.payload) }
  }
  private fits(m: Kept, q: string): boolean {
    const text = `${m.payload.headers.map((h) => decoded(h.value)).join(' ')} ${all(m.payload).map((p) => (p.mimeType.startsWith('text/') ? p.bytes?.toString('utf8') : p.filename) ?? '').join(' ')}`.toLowerCase()
    if (!/\bin:(?:trash|spam|anywhere)\b/.test(q) && (m.labelIds.includes('TRASH') || m.labelIds.includes('SPAM'))) return false
    // (one OR other)
    const either = /\(([^()]*)\)/g
    if (![...q.matchAll(either)].every((g) => g[1]!.split(' OR ').some((x) => this.fits(m, x)))) return false
    return (q.replace(either, ' ').match(/(?:[^\s"]+:)?"[^"]*"|\S+/g) ?? []).every((w) => {
      const [, no, key, v] = /^(-?)(?:([a-z0-9_]+):)?"?([^"]*)"?$/i.exec(w)!
      const has = ((): boolean => {
        if (!key) return text.includes(v!.toLowerCase())
        if (key === 'in') return v === 'anywhere' || m.labelIds.includes(v!.toUpperCase())
        if (key === 'is') return m.labelIds.includes(v!.toUpperCase())
        if (key === 'newer_than') return m.at >= this.now - Number(/\d+/.exec(v!)![0]) * (v!.endsWith('h') ? 3_600_000 : 86_400_000)
        if (key === 'after') return m.at >= Number(v) * 1000
        if (key === 'rfc822msgid') return value(m.payload.headers, 'Message-ID').replace(/[<>]/g, '') === v
        return decoded(value(m.payload.headers, key)).toLowerCase().includes(v!.toLowerCase())
      })()
      return no ? !has : has
    })
  }

  private async answer(q: IncomingMessage, s: ServerResponse): Promise<void> {
    const chunks: Buffer[] = []
    for await (const c of q) chunks.push(c as Buffer)
    const body = Buffer.concat(chunks)
    const u = new URL(q.url!, 'http://x')
    const path = u.pathname.replace(/^\/upload/, '').replace('/gmail/v1/users/me', '')
    this.asked.push(`${q.method} ${u.pathname.startsWith('/upload') ? 'upload ' : ''}${path}${u.search}`)
    const say = (status: number, v: unknown): void => { s.statusCode = status; s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(v)) }
    const no = (status: number, reason: string): void => say(status, { error: { code: status, message: reason, errors: [{ reason, message: reason }] } })
    const bad = this.fail.findIndex((f) => f.path.test(`${q.method} ${path}`))
    if (bad >= 0) { const [f] = this.fail.splice(bad, 1); return no(f!.status, f!.reason ?? 'fault') }
    let out: unknown
    try { out = this.work(q, path, u, body) } catch (e) { const [status, reason] = String((e as Error).message).split(' '); return no(Number(status) || 500, reason ?? String(e)) }
    const lost = this.lose.findIndex((l) => l.test(`${q.method} ${path}`))
    if (lost >= 0) { this.lose.splice(lost, 1); s.destroy(); return }
    say(200, out ?? {})
  }

  private work(q: IncomingMessage, path: string, u: URL, body: Buffer): unknown {
    const full = this.scopes.includes('modify')
    const need = (ok: boolean): void => { if (!ok) throw new Error('403 insufficientPermissions') }
    const find = (id: string): Kept => { const m = this.mails.find((x) => x.id === id); if (!m) throw new Error('404 notFound'); return m }
    const format = u.searchParams.get('format') ?? 'full'
    const only = u.searchParams.getAll('metadataHeaders')
    const { json, raw } = this.sent(q, body)
    const [, kind, id, more, place] = path.split('/')
    if (path === '/profile') return { emailAddress: this.own }
    if (path === '/labels') {
      if (q.method === 'GET') return { labels: this.labels }
      need(full)
      if (this.labels.some((l) => l.name.toLowerCase() === String(json.name).toLowerCase())) throw new Error('409 aborted')
      const l = { id: `Label_${this.labels.length}`, name: String(json.name), type: 'user' as const }
      this.labels.push(l)
      return l
    }
    if (path === '/messages/send') {
      need(this.scopes.includes('send') || full)
      const message = json as { raw?: string; threadId?: string }
      return this.deliver(raw ?? Buffer.from(message.raw!, 'base64url'), message.threadId)
    }
    if (path === '/messages/batchModify') {
      need(full)
      const a = json as { ids: string[]; addLabelIds: string[]; removeLabelIds: string[] }
      for (const l of [...a.addLabelIds, ...a.removeLabelIds]) if (!this.labels.some((x) => x.id === l)) throw new Error('400 invalidLabel')
      for (const m of a.ids.map(find)) m.labelIds = [...new Set([...m.labelIds.filter((l) => !a.removeLabelIds.includes(l)), ...a.addLabelIds])]
      return {}
    }
    if (kind === 'messages' && !id) {
      const words = u.searchParams.get('q')
      if (words) need(full)
      const labels = u.searchParams.getAll('labelIds')
      const most = Number(u.searchParams.get('maxResults') ?? 100)
      const fit = this.mails.filter((m) => labels.every((l) => m.labelIds.includes(l)) && this.fits(m, words ?? 'in:anywhere')).sort((a, b) => b.at - a.at)
      return { messages: fit.slice(0, most).map((m) => ({ id: m.id, threadId: m.threadId })), ...(fit.length > most ? { nextPageToken: 'more' } : {}), resultSizeEstimate: fit.length }
    }
    if (kind === 'messages' && more === 'attachments') {
      need(full)
      const [, mail, at] = /^a\d+-(\w+)-([\d.]+)$/.exec(place!) ?? []
      const p = all(find(mail!).payload).find((x) => (x.partId || '0') === at && x.bytes)
      if (mail !== id || !p) throw new Error('404 notFound')
      return { size: p.bytes!.length, data: p.bytes!.toString('base64url') }
    }
    if (kind === 'messages') { if (format === 'full') need(full); return this.view(find(id!), format, only) }
    if (kind === 'threads') {
      if (format === 'full') need(full)
      const mails = this.mails.filter((m) => m.threadId === id && !m.labelIds.includes('TRASH'))
      if (mails.length === 0) throw new Error('404 notFound')
      return { id, messages: mails.map((m) => this.view(m, format, only)) }
    }
    if (kind === 'drafts') { need(full); return this.draft(q, id, json, raw, format, u) }
    throw new Error('404 noSuchPath')
  }

  private draft(q: IncomingMessage, id: string | undefined, json: Record<string, unknown>, raw: Buffer | null, format: string, u: URL): unknown {
    const m = json.message as { raw?: string; threadId?: string } | undefined
    const find = (x: string | undefined) => { const d = this.drafts.find((y) => y.id === x); if (!d) throw new Error('404 notFound'); return d }
    const short = (d: { id: string; mail: Kept }): unknown => ({ id: d.id, message: { id: d.mail.id, threadId: d.mail.threadId, labelIds: d.mail.labelIds } })
    if (q.method === 'POST' && id === 'send') {
      const d = find(String(json.id))
      this.drafts = this.drafts.filter((x) => x !== d)
      this.mails = this.mails.filter((x) => x !== d.mail)
      return this.deliver(d.mail.raw, d.mail.threadId)
    }
    if (q.method === 'POST') {
      const mail = this.put(raw ?? Buffer.from(m!.raw!, 'base64url'), { labels: ['DRAFT'], ...(m?.threadId ? { thread: m.threadId } : {}) })
      const d = { id: `d${this.drafts.length + 1}-${mail.id}`, mail }
      this.drafts.unshift(d)
      return short(d)
    }
    if (q.method === 'PUT') {
      const d = find(id)
      this.mails = this.mails.filter((x) => x !== d.mail)
      d.mail = this.put(raw ?? Buffer.from(m!.raw!, 'base64url'), { labels: ['DRAFT'], ...(m?.threadId ? { thread: m.threadId } : {}) })
      return short(d)
    }
    if (id) { const d = find(id); return { id: d.id, message: this.view(d.mail, format, []) } }
    const most = Number(u.searchParams.get('maxResults') ?? 100)
    const fit = this.drafts.filter((d) => this.fits(d.mail, u.searchParams.get('q') ?? ''))
    return { drafts: fit.slice(0, most).map(short), ...(fit.length > most ? { nextPageToken: 'more' } : {}) }
  }

  /** As Gmail does: our own Message-ID is replaced, our own other lines stay, Bcc is taken off for the others. */
  private deliver(raw: Buffer, thread: string | undefined): unknown {
    const text = raw.toString('latin1').replace(/^Message-ID: .*$/im, `Message-ID: <gmail-${++numbers}@mail.example>`)
    const known = thread && this.mails.some((m) => m.threadId === thread) ? thread : undefined
    const m = this.put(Buffer.from(text, 'latin1'), { labels: ['SENT'], ...(known ? { thread: known } : {}) })
    return { id: m.id, threadId: m.threadId, labelIds: m.labelIds }
  }

  /** What came in: plain JSON, or JSON and a file in two parts. */
  private sent(q: IncomingMessage, body: Buffer): { json: Record<string, unknown>; raw: Buffer | null } {
    const type = q.headers['content-type'] ?? ''
    if (body.length === 0) return { json: {}, raw: null }
    if (!type.startsWith('multipart/related')) return { json: JSON.parse(body.toString('utf8')) as Record<string, unknown>, raw: null }
    const p = parse(Buffer.concat([Buffer.from(`Content-Type: ${type}\r\n\r\n`), body]))
    return { json: JSON.parse(p.parts![0]!.bytes!.toString('utf8')) as Record<string, unknown>, raw: p.parts![1]!.bytes! }
  }
}

/** One plain email as text. */
export function plainMail(o: { from: string; to?: string; cc?: string; subject: string; text: string; id?: string; more?: string[]; date?: string; type?: string }): string {
  return [`From: ${o.from}`, `To: ${o.to ?? 'asha@studio.example'}`, ...(o.cc ? [`Cc: ${o.cc}`] : []), `Subject: ${o.subject}`, `Date: ${o.date ?? 'Fri, 15 Jan 2027 10:00:00 +0530'}`, `Message-ID: ${o.id ?? `<${Math.abs(o.subject.length * 7919 + o.text.length)}@x.example>`}`, ...(o.more ?? []), `Content-Type: ${o.type ?? 'text/plain; charset=UTF-8'}`, '', o.text].join('\n')
}
