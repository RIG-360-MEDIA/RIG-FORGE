/**
 * Forge's side of the link to the coworker's own browser program. Every request carries a fresh ticket for one firm, person
 * and job. The address comes from this installation's settings only, never from a person or a model.
 */
import { browserTicket, type BrowserWho, type LiveMode, type Signer } from './browser-ticket'
import { OutboundError, outboundFetch } from './outbound'

export interface BrowserPlace { url: string; privateKey: string }
export interface BrowserOutcome { status: 'done' | 'failed' | 'unsure'; result: unknown; /** Someone is or was signed in in that browser. */ personal?: boolean }

/** `reached` false: the request surely never arrived, so nothing was done. */
export class BrowserDoorError extends Error {
  constructor(readonly why: string, readonly reached: boolean) { super(why) }
}

const MOST = 40 * 1024 * 1024

export class BrowserDoor {
  constructor(private readonly by: Signer, private readonly place: BrowserPlace) {}

  /** Begins a line to the live picture. Whether it may only watch, or also take over, stands in the ticket itself. */
  view(who: BrowserWho, mode: LiveMode): Promise<unknown> {
    return this.json(who, 'view', {}, { mode, timeoutMs: 25_000 })
  }

  async ask(who: BrowserWho, path: string, content: unknown, o: { timeoutMs?: number; signal?: AbortSignal; mode?: LiveMode } = {}): Promise<{ type: string; headers: Readonly<Record<string, string>>; body: Buffer }> {
    const body = JSON.stringify(content)
    let res: Awaited<ReturnType<typeof outboundFetch>>
    try {
      res = await outboundFetch(`${this.place.url.replace(/\/+$/, '')}/${path}`, {
        method: 'POST', body, maxRedirects: 0, timeoutMs: o.timeoutMs ?? 100_000, maxBytes: MOST, signal: o.signal,
        headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), authorization: `Ticket ${browserTicket({ by: this.by, privateKey: this.place.privateKey }, who, path, body, { mode: o.mode })}` },
      }, { allowAddress: () => true })
    } catch (e) {
      const refused = e instanceof OutboundError && (e.why === 'not-found' || /ECONNREFUSED|EHOSTUNREACH|ENETUNREACH/.test(e.message))
      throw new BrowserDoorError('own-browser-away', !refused)
    }
    if (res.status === 200 || res.status === 204) return { type: res.headers['content-type'] ?? '', headers: res.headers, body: res.body }
    let why = 'own-browser-broken'
    try { why = String((JSON.parse(res.body.toString('utf8')) as { why?: unknown }).why ?? why).slice(0, 60) } catch { /* not ours */ }
    // Refused at the door: the command itself never began.
    throw new BrowserDoorError(why, res.status >= 500 && res.status !== 503)
  }

  async json(who: BrowserWho, path: string, content: unknown, o: { timeoutMs?: number; signal?: AbortSignal; mode?: LiveMode } = {}): Promise<unknown> {
    return JSON.parse((await this.ask(who, path, content, o)).body.toString('utf8')) as unknown
  }
}
