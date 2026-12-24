// The coworkers' own browser, played by a small program on this computer. It speaks the real language of the real one: signed
// tickets from two keys, the same paths, the same answers. The pages are pretend. The real one with a real Chromium has its
// own tests (tests/coworkers-lab/browser-*.lab.ts); here the question is what a coworker makes of it.
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { signInShape } from '../../../coworkers/browser/sign-ins'
import { publicHalf, readBrowserTicket, UsedTickets, type BrowserClaims, type LiveMode } from '../../../lib/coworkers/browser-ticket'
import type { Place, Trace } from './place'
import { No, Sites } from './sites'

type Args = Record<string, unknown>
const newKey = (): string => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
export const webKey = newKey()
/** Locks the kept sign-ins of the exam. Made up afresh for every run. */
export const signInSecret = randomBytes(24).toString('hex')

export class OwnBrowser {
  private readonly server = http.createServer((q, r) => void this.handle(q, r))
  private readonly used = new UsedTickets()
  private readonly keys: { worker: string; web: string }
  private readonly lines = new Map<string, { job: string; mode: LiveMode }>()
  private readonly past = new Map<string, unknown>()
  private readonly up = Date.now()
  private sites!: Sites
  private place!: Place
  private org = ''
  private personHas: string | null = null
  private typed = ''
  private no = 0
  /** How often a page of this browser was opened, read or pressed. */
  steps = 0
  /** The person looks at the live picture between two steps of the coworker. */
  between: ((job: string) => Promise<void>) | null = null
  url = ''

  constructor(workerKey: string) { this.keys = { worker: publicHalf(workerKey), web: publicHalf(webKey) } }
  async start(): Promise<this> {
    await new Promise<void>((ok, no) => { this.server.once('error', no); this.server.listen(0, '127.0.0.1', ok) })
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
    return this
  }
  serve(org: string, place: Place, trace: Trace): void { Object.assign(this, { org, place, sites: new Sites(place, trace, false) }) }
  async stop(): Promise<void> { this.server.closeAllConnections(); await new Promise<void>((r) => this.server.close(() => r())) }

  private async handle(q: http.IncomingMessage, r: http.ServerResponse): Promise<void> {
    const say = (status: number, x: unknown): void => { r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(x ?? null)) }
    try {
      const path = (q.url ?? '').slice(1)
      const parts: Buffer[] = []
      for await (const c of q) parts.push(c as Buffer)
      const body = Buffer.concat(parts)
      const t = readBrowserTicket(/^Ticket (\S+)$/.exec(q.headers.authorization ?? '')?.[1], this.keys, path, body)
      if (!t.ok || !this.used.use(t.claims) || t.claims.orgId !== this.org) return say(401, { why: t.ok ? 'used' : t.why })
      say(200, await this.does(path, t.claims, JSON.parse(body.toString('utf8') || 'null') as Args))
    } catch (e) { if (!r.headersSent) say(e instanceof No ? 409 : 500, { why: e instanceof No ? e.message : 'broken' }) }
  }

  private async does(path: string, c: BrowserClaims, a: Args): Promise<unknown> {
    switch (path) {
      case 'do': return this.command(c.jobId, a)
      case 'sign-in': { this.sites.signIn(signInShape.parse(a).site); return { ok: true } }
      case 'end': { this.sites.signedIn.clear(); return { ok: true } }
      case 'view': { const line = randomBytes(12).toString('hex'); this.lines.set(line, { job: c.jobId, mode: c.mode ?? 'watch' }); return { line, mode: c.mode, width: 1280, height: 800, everyMs: 250 } }
      case 'live': return this.picture(c.jobId, this.line(c.jobId, a.line).mode)
      case 'state': { const o = this.sites.open(c.jobId); return o ? { open: true, address: o.address, hands: this.hands(c.jobId) } : { open: false } }
      case 'hands': return this.wheel(c.jobId, a)
      default: throw new No('not-found')
    }
  }

  private async command(job: string, a: Args): Promise<unknown> {
    const args = a.args as Args
    if (a.what === 'did') return { status: 'done', personal: false, result: { known: this.past.get(String(args.id)) ?? null, upSince: this.up } }
    const known = this.past.get(String(a.id))
    if (known) return known
    // "Done" on the card also gives the browser back, when the person forgot to.
    if (args.done && this.personHas === job) { this.personHas = null; this.sites.afresh(job) }
    let out: unknown
    try {
      if (this.personHas === job) throw new No('person-is-using-it')
      this.steps++
      out = { status: 'done', result: this.sites.answer(String(a.what), args), personal: this.sites.signedIn.size > 0 }
    } catch (e) {
      if (!(e instanceof No)) throw e
      out = { status: 'failed', result: { why: e.message }, personal: this.sites.signedIn.size > 0 }
    }
    if (a.hasEffect) this.past.set(String(a.id), out)
    await this.between?.(job)
    return out
  }

  private line(job: string, line: unknown): { mode: LiveMode } {
    const l = this.lines.get(String(line))
    if (!l || l.job !== job) throw new No('line-ended')
    return l
  }
  private hands = (job: string): 'person' | 'coworker' => (this.personHas === job ? 'person' : 'coworker')
  /** The picture holds the address of the page it shows, so the exam can tell a true one from an old one. */
  private picture(job: string, mode: LiveMode): object {
    const o = this.sites.open(job)
    if (!o) return { open: false, no: 0 }
    if (this.hands(job) === 'person' && mode !== 'drive') return { open: true, no: ++this.no, hands: 'person' }
    return { open: true, no: ++this.no, hands: this.hands(job), ...o, picture: Buffer.from(o.address).toString('base64') }
  }

  private wheel(job: string, a: Args): object {
    if (this.line(job, a.line).mode !== 'drive') throw new No('only-watching')
    const o = this.sites.open(job)
    if (!o) throw new No('no-page-open')
    if (a.do === 'take') { this.personHas = job; this.typed = ''; return { ok: true, waiting: false } }
    const host = new URL(o.address).hostname
    if (a.do === 'give') {
      this.personHas = null
      const signIn = a.keepSignIn && this.sites.signedIn.has(host) ? { signIn: keptFor(host) } : {}
      return { ok: true, ...signIn }
    }
    if (this.personHas !== job) throw new No('not-your-turn')
    for (const e of (a.events ?? []) as Array<{ kind: string; type?: string; key?: string; text?: string }>) {
      if (e.kind === 'text') this.typed += e.text ?? ''
      if (e.kind === 'key' && e.type === 'down' && e.key === 'Enter' && this.typed === this.place.passwords?.[host]) { this.sites.signIn(host); this.sites.afresh(job) }
    }
    return { ok: true }
  }
}

/** What the real browser hands over for a sign-in: the cookies of that one site. */
export const keptFor = (host: string): object => ({ site: host, origin: `https://${host}`, cookies: [{ name: 'session', value: 'made-up', domain: host, path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' }], store: {} })
