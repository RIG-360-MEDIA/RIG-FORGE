/**
 * Watching and taking over. The person's page shows a ticket once and gets a line; with it, it asks for pictures and, when
 * the ticket was for driving, passes on the person's mouse and keys. A picture is only made when somebody asks. The last one
 * stays in memory for a moment and is never written anywhere.
 */
import { randomBytes } from 'node:crypto'

import type { LiveMode } from '../../lib/coworkers/browser-ticket'
import type { Browsers, Who } from './browsers'
import { VIEW, type PersonBrowser } from './person-browser'

/** Not more than about four a second for a page that only asks now and then, however many look. */
const EVERY_MS = 250
/** For one that waits for the next picture: as soon as the page looks different, but never faster than this. */
const FASTEST_MS = 100
/** So long a question may wait for something new. */
export const MOST_WAIT_MS = 8_000
/** A page that stops asking has gone. */
const LINE_MS = 15_000
/** So long before it is closed the person is told. */
const SAY_MS = 2 * 60_000
const MOST_LINES = 6

export interface Picture { open: boolean; picture?: string; title?: string; address?: string; hands?: 'person' | 'coworker'; asks?: { type: string; text: string } | null; /** The page waits for a file of the person. */ wantsFile?: { many: boolean }; /** Files the site gave while the person drives: they go into the job. */ got?: Array<{ name: string; kept: boolean }>; /** The person asked for the wheel and does not have it yet, and why. */ passing?: 'waiting' | 'typed-text-waiting' | null }
/** The newest picture of a job. `mark`: what Chromium knew when it was made. */
interface Newest { no: number; at: number; mark: string | null; got: Picture | null; /** It could not be drawn just now: nobody gets that answer twice. */ failed: boolean; making: Promise<void> | null }
interface Line { who: Who; mode: LiveMode; asked: number }
export class LiveError extends Error { constructor(readonly why: string) { super(why) } }

const jobKey = (w: Who): string => JSON.stringify([w.orgId, w.userId, w.jobId])

export class Live {
  private readonly lines = new Map<string, Line>()
  private readonly last = new Map<string, Newest>()
  private no = 0
  private readonly timer: NodeJS.Timeout

  constructor(private readonly browsers: Browsers) {
    this.timer = setInterval(() => this.tidy(), 5_000)
    this.timer.unref()
  }
  stop(): void { clearInterval(this.timer); this.lines.clear(); this.last.clear() }
  /** How many look now. For tests and the health page. */
  get watching(): number { this.tidy(); return this.lines.size }
  /** Pictures in memory. */
  get kept(): number { this.tidy(); return this.last.size }

  tidy(now = Date.now()): void {
    for (const [k, l] of this.lines) if (now - l.asked > LINE_MS) this.lines.delete(k)
    const looked = new Set([...this.lines.values()].map((l) => jobKey(l.who)))
    for (const k of this.last.keys()) if (!looked.has(k)) this.last.delete(k)
  }

  begin(who: Who, mode: LiveMode): { line: string; mode: LiveMode; width: number; height: number; everyMs: number } {
    this.tidy()
    const mine = [...this.lines].filter(([, l]) => jobKey(l.who) === jobKey(who)).sort(([, a], [, b]) => a.asked - b.asked)
    for (const [k] of mine.slice(0, Math.max(0, mine.length - MOST_LINES + 1))) this.lines.delete(k)
    const line = randomBytes(24).toString('base64url')
    this.lines.set(line, { who: { orgId: who.orgId, userId: who.userId, jobId: who.jobId }, mode, asked: Date.now() })
    return { line, mode, ...VIEW, everyMs: EVERY_MS }
  }

  /** A line works only for the person and job it was made for, whoever holds it. */
  private find(who: Who, line: unknown): Line {
    const l = typeof line === 'string' ? this.lines.get(line) : undefined
    if (!l || jobKey(l.who) !== jobKey(who) || Date.now() - l.asked > LINE_MS) throw new LiveError('line-ended')
    l.asked = Date.now()
    return l
  }

  /** One picture for all who look. A page that did not change gives no new one. */
  private make(p: Newest, b: PersonBrowser, job: string, waitMs: number): Promise<void> {
    return (p.making ??= (async () => {
      if (waitMs > 0) await new Promise((r) => { setTimeout(r, Math.max(0, FASTEST_MS - (Date.now() - p.at))) })
      const { mark = null, same, failed = false, ...got } = await pictureOf(b, job, waitMs > 0 ? { after: p.mark, wait: waitMs } : {}, waitMs)
      p.at = Date.now()
      if (same && p.got) return
      Object.assign(p, { no: ++this.no, mark, got, failed })
    })().finally(() => { p.making = null }))
  }

  /** `since`: the number of the picture the page has. `wait`: so long it may take until there is a newer one. */
  async look(who: Who, line: unknown, since: unknown, wait = 0): Promise<Record<string, unknown>> {
    const l = this.find(who, line)
    const key = jobKey(who)
    const b = await this.browsers.find(who)
    if (!b) return { open: false, no: 0 }
    let p = this.last.get(key)
    if (!p) { p = { no: 0, at: 0, mark: null, got: null, failed: false, making: null }; this.last.set(key, p) }
    const waitMs = Math.min(MOST_WAIT_MS, Math.max(0, wait))
    const has = p.got !== null && since === p.no
    // Whoever has an older one gets the newest at once, also while somebody else waits for the next.
    const fresh = p.got !== null && !p.failed && (has ? waitMs === 0 && Date.now() - p.at < EVERY_MS : p.making !== null || Date.now() - p.at < EVERY_MS)
    if (!fresh) await this.make(p, b, who.jobId, waitMs)
    const got = p.got!
    if (waitMs > 0) l.asked = Date.now()
    // An open window of the person who drives counts as use, also while they only read.
    if (got.hands === 'person' && l.mode === 'drive') b.driven = Date.now()
    // While the person signs in, nobody else sees it: not another open page of theirs, and never the coworker.
    if (got.hands === 'person' && l.mode !== 'drive') return { open: true, no: p.no, hands: 'person' }
    const { picture, ...rest } = got
    const left = b.closesAt - Date.now()
    return { ...rest, no: p.no, ...(got.open && left < SAY_MS ? { closesInSeconds: Math.max(0, Math.round(left / 1000)) } : {}), ...(p.no === since ? {} : { picture }) }
  }

  /** Without a picture: is a page of this job open, and whose hands are on it? */
  async state(who: Who): Promise<Record<string, unknown>> {
    const b = await this.browsers.find(who)
    return b ? hands<Record<string, unknown>>(b, 'state', { job: who.jobId }) : { open: false }
  }

  async drive(who: Who, line: unknown, ask: { do: 'take' | 'give' | 'input'; keep?: boolean; events?: unknown[] }): Promise<{ address?: string; waiting?: boolean }> {
    const l = this.find(who, line)
    if (l.mode !== 'drive') throw new LiveError('only-watching')
    const b = await this.browsers.find(who)
    if (!b) throw new LiveError('no-page-open')
    b.lastUsed = Date.now()
    if (ask.do === 'input') { b.driven = b.lastUsed; await hands(b, 'input', { job: who.jobId, events: ask.events ?? [] }); return {} }
    if (ask.do === 'take') {
      // From here on someone may be signed in here.
      b.personal = true
      const { waiting } = await hands<{ waiting: boolean }>(b, 'take', { job: who.jobId, keep: ask.keep ?? null })
      this.last.delete(jobKey(who))
      return { waiting }
    }
    this.last.delete(jobKey(who))
    b.driven = 0
    return hands<{ address: string }>(b, 'give', { job: who.jobId })
  }
}

/** So long a page that is still loading may hold up its picture. */
const DRAWN_MS = 3_000
const tooLong = (more: number): Promise<never> => new Promise((_, no) => { setTimeout(() => no(new LiveError('not-drawn')), DRAWN_MS + more).unref() })
/** While a page is changing it cannot always be drawn. That is no closed page: then what is known goes without a picture. */
const pictureOf = (b: PersonBrowser, job: string, more: { after?: string | null; wait?: number }, waitMs: number): Promise<Picture & { mark?: string | null; same?: boolean; failed?: boolean }> =>
  Promise.race([hands<Picture>(b, 'picture', { job, ...more }), tooLong(waitMs)]).catch(async () => ({ ...(await hands<Picture>(b, 'state', { job })), failed: true })).catch((): Picture => ({ open: false }))

async function hands<T>(b: PersonBrowser, what: string, args: unknown): Promise<T> {
  const r = await b.hands(what, args)
  if (!r.ok) throw new LiveError(r.why)
  return r.result as T
}
