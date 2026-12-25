/**
 * Watching and taking over. The person's page shows a ticket once and gets a line; with it, it asks for pictures and, when
 * the ticket was for driving, passes on the person's mouse and keys. A picture is only made when somebody asks. The last one
 * stays in memory for a moment and is never written anywhere.
 */
import { randomBytes } from 'node:crypto'

import type { LiveMode } from '../../lib/coworkers/browser-ticket'
import type { Browsers, Who } from './browsers'
import { VIEW, type PersonBrowser } from './person-browser'

/** Not more than about four a second, however many look. */
const EVERY_MS = 250
/** A page that stops asking has gone. */
const LINE_MS = 15_000
/** So long before it is closed the person is told. */
const SAY_MS = 2 * 60_000
const MOST_LINES = 6

export interface Picture { open: boolean; picture?: string; title?: string; address?: string; hands?: 'person' | 'coworker'; asks?: { type: string; text: string } | null; /** The page waits for a file of the person. */ wantsFile?: { many: boolean }; /** Files the site gave while the person drives: they go into the job. */ got?: Array<{ name: string; kept: boolean }>; /** The person asked for the wheel and does not have it yet, and why. */ passing?: 'waiting' | 'typed-text-waiting' | null }
interface Line { who: Who; mode: LiveMode; asked: number }
export class LiveError extends Error { constructor(readonly why: string) { super(why) } }

const jobKey = (w: Who): string => JSON.stringify([w.orgId, w.userId, w.jobId])

export class Live {
  private readonly lines = new Map<string, Line>()
  private readonly last = new Map<string, { at: number; no: number; made: Promise<Picture> }>()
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

  async look(who: Who, line: unknown, since: unknown): Promise<Record<string, unknown>> {
    const l = this.find(who, line)
    const key = jobKey(who)
    const b = await this.browsers.find(who)
    if (!b) return { open: false, no: 0 }
    let p = this.last.get(key)
    if (!p || Date.now() - p.at >= EVERY_MS) { p = { at: Date.now(), no: ++this.no, made: pictureOf(b, who.jobId) }; this.last.set(key, p) }
    const got = await p.made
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
const tooLong = (): Promise<never> => new Promise((_, no) => { setTimeout(() => no(new LiveError('not-drawn')), DRAWN_MS).unref() })
/** While a page is changing it cannot always be drawn. That is no closed page: then what is known goes without a picture. */
const pictureOf = (b: PersonBrowser, job: string): Promise<Picture> =>
  Promise.race([hands<Picture>(b, 'picture', { job }), tooLong()]).catch(() => hands<Picture>(b, 'state', { job })).catch((): Picture => ({ open: false }))

async function hands<T>(b: PersonBrowser, what: string, args: unknown): Promise<T> {
  const r = await b.hands(what, args)
  if (!r.ok) throw new LiveError(r.why)
  return r.result as T
}
