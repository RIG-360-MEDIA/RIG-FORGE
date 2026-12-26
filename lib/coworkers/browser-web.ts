/** The page's way to the coworkers' own browser. Off unless this installation names one, so the page shows no picture. */
import type { NextRequest } from 'next/server'
import type { z } from 'zod'

import { BrowserDoor, BrowserDoorError, type BrowserCarrier, type BrowserPlace } from './browser-door'
import { BrowserLine } from './browser-line'
import { SiteSignIns } from './browser-signins'
import { readBrowserTicket, UsedTickets } from './browser-ticket'
import { BrowserView, type Viewer } from './browser-view'
import { refused, route, type Coworkers } from './web'

/** One for this whole program, also when its parts are loaded twice. */
const kept = globalThis as typeof globalThis & { coworkersBrowserLine?: { line: BrowserLine; used: UsedTickets } }
const shared = (): { line: BrowserLine; used: UsedTickets } => (kept.coworkersBrowserLine ??= { line: new BrowserLine(), used: new UsedTickets() })
/** In place of an address: the browser stands where nothing can reach it, and our worker there comes to fetch the requests. */
const THROUGH_WORKER = 'through-worker'
const carrier: BrowserCarrier = (...a) => shared().line.ask(...a)

const place = (): BrowserPlace | null => {
  const [url, privateKey] = [process.env.COWORKERS_BROWSER_URL ?? '', process.env.COWORKERS_BROWSER_WEB_KEY ?? '']
  if (url === THROUGH_WORKER) return privateKey !== '' ? { url: carrier, privateKey } : null
  return /^https?:\/\/[^/@]+\/?$/.test(url) && privateKey !== '' ? { url, privateKey } : null
}
export const signInsOf = (c: Pick<Coworkers, 'db'>): SiteSignIns => new SiteSignIns({ db: c.db, secret: process.env.FIELD_ENCRYPTION_KEY ?? '' })

/** Not this person's job and no such job look the same. `bytesUpTo`: the body is a file, not JSON. */
export function browserRoute<B>(schema: z.ZodType<B> | undefined, work: (v: BrowserView, who: Viewer, body: B, request: NextRequest) => Promise<unknown | null>, bytesUpTo = 0): ReturnType<typeof route<B>> {
  return route<B>(async (c, body, _params, request): Promise<unknown> => {
    const p = place()
    try {
      return (await work(new BrowserView({ db: c.db, door: p && new BrowserDoor('web', p), signIns: signInsOf(c) }), { orgId: c.who.orgId, userId: c.who.userId }, body, request)) ?? refused('not-found', 404)
    } catch (e) {
      if (e instanceof BrowserDoorError) return refused(e.why, e.why === 'no-own-browser' ? 404 : 409)
      throw e
    }
  }, schema, bytesUpTo)
}

const MOST_ANSWER = 8 * 1024 * 1024
/**
 * Where our own worker comes to fetch what the page asks of the browser, and brings the answer. No login and no cookie: only
 * the worker's signature counts, for this path, this content, this minute, once. Everything else gets "not found".
 */
export function lineRoute<B>(path: 'line-next' | 'line-answer', schema: z.ZodType<B>, work: (line: BrowserLine, body: B, signal: AbortSignal) => unknown) {
  return async (request: NextRequest): Promise<Response> => {
    const no = (status: number): Response => Response.json({ success: false, error: 'Not found' }, { status, headers: { 'cache-control': 'no-store' } })
    const worker = process.env.COWORKERS_COMMAND_PUBLIC_KEY ?? ''
    if (worker === '' || process.env.COWORKERS_BROWSER_URL !== THROUGH_WORKER || !process.env.COWORKERS_ORG_IDS) return no(404)
    if (Number(request.headers.get('content-length') ?? 0) > MOST_ANSWER) return no(413)
    const text = await request.text()
    if (text.length > MOST_ANSWER) return no(413)
    const { line, used } = shared()
    const t = readBrowserTicket(/^Ticket (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1], { worker }, path, text)
    if (!t.ok || !used.use(t.claims)) return no(404)
    let raw: unknown
    try { raw = JSON.parse(text) } catch { return no(400) }
    const body = schema.safeParse(raw)
    if (!body.success) return no(400)
    return Response.json({ success: true, data: await work(line, body.data, request.signal) }, { headers: { 'cache-control': 'no-store' } })
  }
}
