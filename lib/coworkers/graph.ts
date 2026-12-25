/**
 * The one door to Microsoft Graph. The person's key goes to graph.microsoft.com and nowhere else; files are carried to and
 * from the addresses Graph names, without the key, and only on Microsoft's own hosts. What is certain not to have happened
 * is a NotDoneError. A line that is lost after something was sent is an ordinary error: the gate then says "not sure" and
 * the tool looks it up.
 */
import { NotDoneError } from './tools'
import type { MicrosoftKeys } from './microsoft-keys'
import type { MicrosoftPart } from './microsoft-parts'
import { OutboundError, type OutboundRequest, type OutboundResponse } from './outbound'
import type { Owner } from './owner-lock'
import type { PluginFetcher } from './plugin-client'

export const GRAPH = 'https://graph.microsoft.com'
const BASE = `${GRAPH}/v1.0`
const MB = 1024 * 1024
const LIMITS = { httpsOnly: true, maxRedirects: 0, manual: true, timeoutMs: 30_000, maxBytes: 8 * MB } as const
/** It may ask us to wait. A tool has two minutes, so longer than this is told to the person instead. */
const LONGEST_WAIT_S = 15
const MOST_WAITS = 3
/** What fits in one piece: a multiple of 320 KiB, under 4 MB so that Outlook takes it too: learn.microsoft.com/graph/api/driveitem-createuploadsession and /graph/outlook-large-attachments */
export const PIECE = 10 * 320 * 1024
/** Work accounts keep files on sharepoint.com; the pages of Graph also show 1drv.com. Large attachments go to Outlook's own host. */
const FILE_HOSTS = /^(?:[a-z0-9-]+\.)+(?:sharepoint\.com|1drv\.com)$/
const MAIL_HOSTS = /^outlook\.office(?:365)?\.com$/

export type GraphWho = Owner & { signal?: AbortSignal }
export interface GraphAsk {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  /** After /v1.0. Every part that comes from outside this program goes through `seg`. */
  path: string
  query?: Readonly<Record<string, string>>
  body?: unknown
  headers?: Readonly<Record<string, string>>
  /** For an answer that is a file. */
  maxBytes?: number
  /** A POST that only asks something, such as a search. A lost line is then no worry. */
  onlyAsks?: boolean
}
export interface GraphAnswer { status: number; body: Record<string, unknown>; headers: Readonly<Record<string, string>>; raw: Buffer }

/** Graph said no. `code` is its own name for the reason; its sentence is outside text and stays here. */
export class GraphNo extends NotDoneError {
  constructor(readonly status: number, readonly code: string) {
    super(status === 401 ? 'microsoft-connect-again' : status === 403 ? 'microsoft-does-not-allow-this' : status === 404 || status === 410 ? 'not-found' : status === 429 ? 'microsoft-busy' : status === 423 ? 'file-in-use' : status === 409 || status === 412 ? 'changed-meanwhile' : status >= 500 ? 'microsoft-not-answering' : 'microsoft-said-no')
  }
}

export const seg = (part: string): string => {
  if (part === '' || part === '.' || part === '..') throw new NotDoneError('not-found')
  return encodeURIComponent(part)
}
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
export const records = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter(isRecord) : [])
export const text = (v: unknown): string => (typeof v === 'string' ? v : '')
export const within = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {})
function json(res: OutboundResponse): Record<string, unknown> {
  try { return within(JSON.parse(res.body.toString('utf8'))) } catch { return {} }
}
const codeOf = (res: OutboundResponse): string => { const c = text(within(json(res).error).code); return /^[\w.]{1,80}$/.test(c) ? c : 'unknown' }
/** Before the line stood: nothing can have happened. */
const neverThere = (e: unknown): boolean => e instanceof OutboundError && ['bad-address', 'not-secure', 'inside-address', 'not-found'].includes(e.why)
/** "Retry-After" is in seconds: learn.microsoft.com/graph/throttling. Without it we wait a little longer each time. */
const waitOf = (res: OutboundResponse, nth: number): number => { const s = Number(res.headers['retry-after']); return Number.isFinite(s) && s >= 0 && res.headers['retry-after'] !== undefined ? s : 2 ** (nth + 1) }

export interface GraphConfig { fetcher: PluginFetcher; keys: Pick<MicrosoftKeys, 'key' | 'use'>; sleep?: (ms: number) => Promise<void> }

export class Graph {
  constructor(private readonly cfg: GraphConfig) {}
  private sleep(s: number): Promise<void> { return (this.cfg.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(s * 1000) }

  /** What this person has turned on at Microsoft, and since when. */
  use(w: GraphWho): ReturnType<MicrosoftKeys['use']> { return this.cfg.keys.use(w) }
  async account(w: GraphWho, part: MicrosoftPart): Promise<string | null> { return (await this.cfg.keys.key(w, part)).account }

  async ask(w: GraphWho, part: MicrosoftPart, a: GraphAsk): Promise<GraphAnswer> {
    const query = a.query && Object.keys(a.query).length > 0 ? `?${Object.entries(a.query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}` : ''
    const got = await this.at(w, part, `${BASE}${a.path}${query}`, a)
    if (got.status >= 300) throw new GraphNo(got.status, 'redirect')
    return got
  }

  /** The next page stands at an address Graph gives. It is followed only when it is Graph's own: learn.microsoft.com/graph/paging */
  async pages(w: GraphWho, part: MicrosoftPart, a: GraphAsk, most: number, pages = 10): Promise<{ value: Array<Record<string, unknown>>; more: boolean }> {
    let got = await this.ask(w, part, a)
    const value = records(got.body.value)
    for (let i = 1; ; i++) {
      const next = got.body['@odata.nextLink']
      if (next === undefined || next === null) return { value: value.slice(0, most), more: value.length > most }
      if (value.length >= most || i >= pages) return { value: value.slice(0, most), more: true }
      got = await this.at(w, part, ownPage(next), { path: '', headers: a.headers })
      value.push(...records(got.body.value))
    }
  }

  private async at(w: GraphWho, part: MicrosoftPart, address: string, a: GraphAsk): Promise<GraphAnswer> {
    const reads = (a.method ?? 'GET') === 'GET' || a.onlyAsks === true
    let [key, again] = [await this.cfg.keys.key(w, part), false]
    for (let nth = 0; ; nth++) {
      const res = await this.once(address, { method: a.method ?? 'GET', headers: { accept: 'application/json', ...a.headers, ...(a.body === undefined ? {} : { 'content-type': 'application/json' }), authorization: `Bearer ${key.token}` }, body: a.body === undefined ? undefined : JSON.stringify(a.body), signal: w.signal, ...(a.maxBytes ? { maxBytes: a.maxBytes, timeoutMs: 60_000 } : {}) }, reads)
      if (res.status >= 200 && res.status < 300) return { status: res.status, body: a.maxBytes ? {} : json(res), headers: res.headers, raw: res.body }
      // Turned away at the door, so nothing ran: once more with a new key.
      if (res.status === 401 && !again) { key = await this.cfg.keys.key(w, part, key.token); again = true; continue }
      if (res.status === 429 && nth < MOST_WAITS && waitOf(res, nth) <= LONGEST_WAIT_S) { await this.sleep(waitOf(res, nth)); continue }
      // After a fault on its side nobody knows whether it was done. A read is simply asked once more.
      if (res.status >= 500) { if (!reads) throw new Error(`microsoft-not-answering: ${res.status}`); if (nth === 0) { await this.sleep(1); continue } }
      if (res.status >= 300 && res.status < 400) return { status: res.status, body: {}, headers: res.headers, raw: res.body }
      throw new GraphNo(res.status, codeOf(res))
    }
  }

  private async once(address: string, req: OutboundRequest, reads: boolean): Promise<OutboundResponse> {
    try {
      return await this.cfg.fetcher(address, { ...LIMITS, ...req })
    } catch (e) {
      if (e instanceof OutboundError && e.why === 'too-large') { if (reads) throw new NotDoneError('too-big'); throw e }
      if (reads || neverThere(e)) throw new NotDoneError('microsoft-not-answering')
      throw e
    }
  }

  /** The content of a file. Graph answers with a short-lived address that needs no key: learn.microsoft.com/graph/api/driveitem-get-content */
  async bytes(w: GraphWho, part: MicrosoftPart, path: string, most: number): Promise<Buffer> {
    const res = await this.at(w, part, `${BASE}${path}`, { path })
    if (res.status !== 302) throw new NotDoneError('microsoft-said-no')
    const got = await this.once(ownHost(res.headers.location, FILE_HOSTS), { maxBytes: most, timeoutMs: 60_000, signal: w.signal }, true)
    if (got.status !== 200) throw new GraphNo(got.status, codeOf(got))
    return got.body
  }

  /**
   * Bytes in pieces to an address Graph gave for exactly this: learn.microsoft.com/graph/api/driveitem-createuploadsession.
   * Only the last piece makes the file, so a fault before it leaves everything as it was. After it nobody knows.
   */
  async put(w: GraphWho, uploadUrl: unknown, content: Buffer, kind: 'file' | 'mail'): Promise<Record<string, unknown>> {
    const address = ownHost(uploadUrl, kind === 'file' ? FILE_HOSTS : MAIL_HOSTS)
    for (let from = 0; ; from += PIECE) {
      const piece = content.subarray(from, from + PIECE)
      const last = from + piece.length >= content.length
      const got = await this.piece(w, address, piece, `bytes ${from}-${from + piece.length - 1}/${content.length}`, last)
      if (last) return json(got)
    }
  }

  private async piece(w: GraphWho, address: string, piece: Buffer, range: string, last: boolean): Promise<OutboundResponse> {
    for (let nth = 0; ; nth++) {
      const res = await this.once(address, { method: 'PUT', headers: { 'content-range': range, 'content-type': 'application/octet-stream', 'content-length': String(piece.length) }, body: piece, timeoutMs: 60_000, signal: w.signal }, !last)
      if (res.status >= 200 && res.status < 300) return res
      if (res.status === 429 && nth < MOST_WAITS && waitOf(res, nth) <= LONGEST_WAIT_S) { await this.sleep(waitOf(res, nth)); continue }
      if (res.status >= 500 && last) throw new Error(`microsoft-not-answering: ${res.status}`)
      if (res.status >= 500 && nth < 2) { await this.sleep(1); continue }
      throw new GraphNo(res.status, codeOf(res))
    }
  }
}

function ownPage(raw: unknown): string {
  if (typeof raw === 'string' && URL.canParse(raw)) { const u = new URL(raw); if (u.origin === GRAPH && u.pathname.startsWith('/v1.0/') && !u.username && !u.password) return u.href }
  throw new NotDoneError('microsoft-odd-address')
}
function ownHost(raw: unknown, hosts: RegExp): string {
  if (typeof raw === 'string' && URL.canParse(raw)) { const u = new URL(raw); if (u.protocol === 'https:' && u.port === '' && !u.username && !u.password && hosts.test(u.hostname)) return u.href }
  throw new NotDoneError('microsoft-odd-address')
}
