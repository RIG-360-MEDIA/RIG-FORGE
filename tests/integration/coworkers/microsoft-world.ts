// A pretend Microsoft: its sign-in page and its Graph, as learn.microsoft.com describes them, with their unpleasant sides.
// Nothing here is a real address that is called: every request of the code under test ends in `fetcher`.
import { createHash, randomBytes } from 'node:crypto'

import { OutboundError, type OutboundRequest, type OutboundResponse } from '../../../lib/coworkers/outbound'

export const LOGIN = 'https://login.microsoftonline.com'
export const GRAPH = 'https://graph.microsoft.com'
export const FORGE = 'https://forge.example'
export const CLIENT = { clientId: 'forge-number', clientSecret: 'forge-half-secret-of-ours' }
export const LOCK = 'a-lock-for-tests-only-0123456789'

export interface Asked { method: string; url: URL; path: string; headers: Record<string, string>; body: string; bytes: Buffer; json: () => Record<string, unknown> }
export interface Answer { status: number; body?: unknown; headers?: Record<string, string> }
/** Answers one request to Graph for this account, or null when it is not its kind. */
export type Handler = (r: Asked, account: string) => Answer | null
interface Grant { account: string; scope: string; until: number }

export const no = (status: number, code: string, message = 'In its own words.'): Answer => ({ status, body: { error: { code, message } } })
const answer = (url: string, a: Answer): OutboundResponse => ({ url, status: a.status, headers: a.headers ?? {}, body: Buffer.isBuffer(a.body) ? a.body : Buffer.from(a.body === undefined ? '' : JSON.stringify(a.body)) })

export class PretendMicrosoft {
  readonly seen: Asked[] = []
  readonly tokenCalls: Array<Record<string, string>> = []
  readonly access = new Map<string, Grant>()
  readonly refresh = new Map<string, Omit<Grant, 'until'>>()
  private readonly codes = new Map<string, { account: string; scope: string; challenge: string; redirect: string }>()
  readonly parts: Handler[] = []
  /** For addresses without a key: downloads and uploads. */
  readonly stores = new Map<string, (r: Asked) => Answer>()
  lastsMs = 3_600_000
  secret = CLIENT.clientSecret
  /** Rights Microsoft leaves out although they were asked for. */
  withheld: string[] = []
  /** The next requests get these answers: 'lost' cuts the line AFTER the work was done, 'away' before. */
  readonly next: Array<{ to: (r: Asked) => boolean; how: Answer | 'lost' | 'away' }> = []
  wait: Promise<void> | null = null
  /** What an admin over there wrote into the field "mail". */
  mailField: string | null = null
  constructor(private readonly now: () => number) {}

  /** The person signs in there with this account and is sent back. */
  approve(address: string, account: string): { state: string | null; code: string; error: null } {
    const u = new URL(address)
    const p = u.searchParams
    if (`${u.origin}${u.pathname}` !== `${LOGIN}/organizations/oauth2/v2.0/authorize` || p.get('client_id') !== CLIENT.clientId || p.get('response_type') !== 'code' || p.get('code_challenge_method') !== 'S256') throw new Error('Microsoft would show a fault')
    const code = `code-${randomBytes(12).toString('hex')}`
    this.codes.set(code, { account, scope: p.get('scope') ?? '', challenge: p.get('code_challenge') ?? '', redirect: p.get('redirect_uri') ?? '' })
    return { state: p.get('state'), code, error: null }
  }

  to(path: string, method?: string): Asked[] { return this.seen.filter((r) => r.path.includes(path) && (!method || r.method === method)) }
  hit(path: string, how: Answer | 'lost' | 'away', method?: string, times = 1): void { for (let i = 0; i < times; i++) this.next.push({ to: (r) => r.path.includes(path) && (!method || r.method === method), how }) }

  readonly fetcher = async (address: string, req: OutboundRequest = {}): Promise<OutboundResponse> => {
    const url = new URL(address)
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? '')
    const r: Asked = { method: req.method ?? 'GET', url, path: decodeURIComponent(url.pathname), headers: Object.fromEntries(Object.entries(req.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])), body: bytes.toString('utf8'), bytes, json: () => JSON.parse(bytes.toString('utf8') || '{}') as Record<string, unknown> }
    this.seen.push(r)
    if (req.httpsOnly !== true || req.maxRedirects !== 0) throw new Error(`a request without its limits: ${address}`)
    const i = this.next.findIndex((n) => n.to(r))
    const planned = i < 0 ? null : this.next.splice(i, 1)[0]!.how
    if (planned === 'away') throw new OutboundError('connection-failed')
    // The real one follows nothing here, and says so instead of handing the redirect back, unless it was asked for it.
    const real = (a: Answer): OutboundResponse => { const out = answer(address, a); if (!req.manual && a.status >= 300 && a.status < 400 && out.headers.location) throw new OutboundError('too-many-redirects'); return out }
    if (planned && planned !== 'lost') return real(planned)
    const out = await this.reply(r)
    if (planned === 'lost') throw new OutboundError('timeout')
    if (out.body !== undefined && req.maxBytes !== undefined && answer(address, out).body.length > req.maxBytes) throw new OutboundError('too-large')
    return real(out)
  }

  private async reply(r: Asked): Promise<Answer> {
    if (r.url.origin === LOGIN) { if (this.wait) await this.wait; return this.token(r) }
    const store = this.stores.get(r.url.host)
    if (store) return r.headers.authorization ? no(401, 'invalidAuthentication', 'A key does not belong here.') : store(r)
    if (r.url.origin !== GRAPH) throw new OutboundError('not-found')
    const g = this.access.get(/^Bearer (.+)$/.exec(r.headers.authorization ?? '')?.[1] ?? '')
    if (!g || g.until <= this.now()) return no(401, 'InvalidAuthenticationToken')
    if (r.path === '/v1.0/me') return { status: 200, body: { mail: this.mailField ?? g.account, userPrincipalName: g.account } }
    const needs = /\/(mailboxSettings|masterCategories)\b/.test(r.path) ? 'MailboxSettings.Read' : /\/(messages|mailFolders)\b/.test(r.path) ? 'Mail.ReadWrite' : /\/(calendar|calendarView|events)\b/.test(r.path) ? 'Calendars.ReadWrite' : 'Files.ReadWrite.All'
    if (!g.scope.split(' ').includes(needs)) return no(403, 'accessDenied')
    for (const p of this.parts) { const a = p(r, g.account); if (a) return a }
    return no(404, 'itemNotFound')
  }

  private give(account: string, scope: string): Answer {
    const [access, refresh] = [`at-${randomBytes(16).toString('hex')}`, `rt-${randomBytes(16).toString('hex')}`]
    const has = scope.split(' ').filter((s) => !this.withheld.includes(s)).join(' ')
    this.access.set(access, { account, scope: has, until: this.now() + this.lastsMs })
    this.refresh.set(refresh, { account, scope: has })
    // The rights come back with the address of the service in front.
    return { status: 200, body: { token_type: 'Bearer', expires_in: this.lastsMs / 1000, access_token: access, refresh_token: refresh, scope: has.split(' ').filter((s) => s !== 'offline_access').map((s) => `${GRAPH}/${s}`).join(' ') } }
  }

  private token(r: Asked): Answer {
    if (r.path !== '/organizations/oauth2/v2.0/token' || r.method !== 'POST') return { status: 404 }
    const f = Object.fromEntries(new URLSearchParams(r.body))
    this.tokenCalls.push(f)
    const bad = (error: string): Answer => ({ status: error === 'invalid_client' ? 401 : 400, body: { error, error_description: 'AADSTS: in its own words' } })
    if (f.client_id !== CLIENT.clientId || f.client_secret !== this.secret) return bad('invalid_client')
    if (f.grant_type === 'authorization_code') {
      const c = this.codes.get(f.code ?? '')
      this.codes.delete(f.code ?? '')
      return c && c.redirect === f.redirect_uri && c.challenge === createHash('sha256').update(f.code_verifier ?? '').digest('base64url') ? this.give(c.account, c.scope) : bad('invalid_grant')
    }
    const g = this.refresh.get(f.refresh_token ?? '')
    return g ? this.give(g.account, g.scope) : bad('invalid_grant')
  }
}
