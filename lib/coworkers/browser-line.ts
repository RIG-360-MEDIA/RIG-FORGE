/**
 * The coworkers' own browser may stand on a computer that nothing on the internet can reach. Then nobody opens a door
 * there: Forge's worker on that computer calls Forge, waits, and is handed what the page asks for. Two halves:
 * `BrowserLine` in the web app keeps the questions for a moment, `walkBrowserLine` in the worker carries them over and back.
 * The worker only carries: the browser program itself checks the web app's ticket on every one.
 *
 * It lives in the memory of the web app. With more than one copy of the web app running, each copy needs a waiting call;
 * the worker keeps several open for that.
 */
import { randomUUID } from 'node:crypto'

import { BrowserDoorError } from './browser-door'
import { browserTicket } from './browser-ticket'

export interface Asked { id: string; path: string; authorization: string; body: string }
export interface Answered { id: string; status: number; body: string }
interface Open { ask: Asked; taken: boolean; ok: (a: { status: number; body: string }) => void }

/** Longer than a waiting call and the pause between two of them. After that the other computer has gone. */
const AWAY_MS = 45_000
const MOST_OPEN = 200
/** What the page may ask for this way. The worker looks too. */
export const LINE_PATHS: readonly string[] = ['view', 'live', 'hands', 'state', 'end']
/** Who a waiting call is for: no person, only the machine. */
const NOBODY = { orgId: 'line', userId: 'line', jobId: 'line' }

export class BrowserLine {
  private readonly open = new Map<string, Open>()
  private queue: string[] = []
  private readonly waiting = new Set<() => void>()
  private heard = 0

  constructor(private readonly now: () => number = Date.now) {}

  get connected(): boolean { return this.waiting.size > 0 || this.now() - this.heard < AWAY_MS }

  /** Asks the browser program over the line. Refused at once when nobody is there to carry it. */
  ask(path: string, authorization: string, body: string, timeoutMs: number, signal?: AbortSignal): Promise<{ status: number; body: string }> {
    if (!this.connected || !LINE_PATHS.includes(path) || this.open.size >= MOST_OPEN) return Promise.reject(new BrowserDoorError('own-browser-away', false))
    const ask: Asked = { id: randomUUID(), path, authorization, body }
    return new Promise((resolve, reject) => {
      const end = (): void => { clearTimeout(timer); signal?.removeEventListener('abort', gone); this.open.delete(ask.id); this.queue = this.queue.filter((x) => x !== ask.id) }
      // Never handed over: surely nothing was done.
      const gone = (): void => { const taken = this.open.get(ask.id)?.taken ?? true; end(); reject(new BrowserDoorError('own-browser-away', taken)) }
      const timer = setTimeout(gone, timeoutMs)
      signal?.addEventListener('abort', gone, { once: true })
      this.open.set(ask.id, { ask, taken: false, ok: (a) => { end(); resolve(a) } })
      this.queue.push(ask.id)
      if (signal?.aborted) { gone(); return }
      this.wake()
    })
  }

  /** The worker waits here. Each question is handed out once. */
  async next(waitMs: number, signal?: AbortSignal): Promise<Asked[]> {
    this.heard = this.now()
    if (this.queue.length === 0 && waitMs > 0 && !signal?.aborted) {
      await new Promise<void>((resolve) => {
        const done = (): void => { clearTimeout(timer); this.waiting.delete(done); signal?.removeEventListener('abort', done); resolve() }
        const timer = setTimeout(done, waitMs)
        signal?.addEventListener('abort', done, { once: true })
        this.waiting.add(done)
      })
      this.heard = this.now()
    }
    // A caller that hung up gets nothing: what it would take could never be answered.
    if (signal?.aborted) { if (this.queue.length > 0) this.wake(); return [] }
    return this.queue.splice(0, 20).flatMap((id) => { const o = this.open.get(id); if (!o) return []; o.taken = true; return [o.ask] })
  }

  /** False when nobody waits for it any more. */
  answer(a: Answered): boolean {
    this.heard = this.now()
    const o = this.open.get(a.id)
    if (!o?.taken) return false
    o.ok({ status: a.status, body: a.body })
    return true
  }

  private wake(): void { const [first] = this.waiting; first?.() }
}

export interface LineWalk {
  /** Forge's own address. */
  forge: string
  /** The browser program next to the worker. */
  browser: string
  /** The worker's own key: Forge knows its public half. */
  commandKey: string
  signal: AbortSignal
  calls?: number
  fetcher: (address: string, init: RequestInit) => Promise<Response>
  onError?: (e: unknown) => void
  /** The pause after a fault: it grows to this. */
  slowestMs?: number
}
class LineFault extends Error { constructor(readonly code: string) { super(`browser-line: ${code}`) } }

/** Carries until the signal says stop. */
export async function walkBrowserLine(o: LineWalk): Promise<void> {
  const get = o.fetcher
  const [forge, browser] = [o.forge.replace(/\/+$/, ''), o.browser.replace(/\/+$/, '')]
  const post = async (path: 'line-next' | 'line-answer', content: unknown, ms: number): Promise<unknown> => {
    const body = JSON.stringify(content)
    const res = await get(`${forge}/api/coworkers/browser-line/${path === 'line-next' ? 'next' : 'answer'}`, {
      method: 'POST', body, redirect: 'error', signal: AbortSignal.any([o.signal, AbortSignal.timeout(ms)]),
      headers: { 'content-type': 'application/json', authorization: `Ticket ${browserTicket({ by: 'worker', privateKey: o.commandKey }, NOBODY, path, body)}` },
    })
    if (!res.ok) { await res.body?.cancel(); throw new LineFault(String(res.status)) }
    return res.json()
  }
  const carry = async (a: Asked): Promise<void> => {
    let out: Omit<Answered, 'id'>
    try {
      if (!LINE_PATHS.includes(a.path)) throw new LineFault('path')
      const res = await get(`${browser}/${a.path}`, { method: 'POST', body: a.body, redirect: 'error', signal: AbortSignal.any([o.signal, AbortSignal.timeout(25_000)]), headers: { 'content-type': 'application/json', authorization: a.authorization } })
      out = { status: res.status, body: await res.text() }
    } catch (e) {
      if (o.signal.aborted) return
      o.onError?.(e)
      out = { status: 502, body: '{"why":"own-browser-away"}' }
    }
    await post('line-answer', { id: a.id, ...out }, 25_000).catch((e: unknown) => { if (!o.signal.aborted) o.onError?.(e) })
  }
  const one = async (): Promise<void> => {
    let faults = 0
    while (!o.signal.aborted) {
      try {
        const got = (await post('line-next', {}, 40_000)) as { data?: { asks?: Asked[] } } | null
        faults = 0
        for (const a of got?.data?.asks ?? []) void carry(a)
      } catch (e) {
        if (o.signal.aborted) return
        // Forge starting again is ordinary: only a fault that stays is worth a line in the log.
        if (++faults === 3) o.onError?.(e)
        await rest(Math.min(o.slowestMs ?? 30_000, 500 * 2 ** Math.min(faults, 7)) * (0.7 + Math.random() * 0.6), o.signal)
      }
    }
  }
  await Promise.all(Array.from({ length: o.calls ?? 3 }, one))
}

const rest = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  if (signal.aborted) { resolve(); return }
  const done = (): void => { clearTimeout(t); signal.removeEventListener('abort', done); resolve() }
  const t = setTimeout(done, ms)
  signal.addEventListener('abort', done, { once: true })
})
