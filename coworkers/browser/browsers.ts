/**
 * All open browsers, not more than the machine can carry, closed when nobody uses them. One for each job a person started,
 * with its helpers: Chromium cannot tell inside one cookie box which job a sign-in was made for, so each has a box of its own,
 * and the sign-in goes with it when that job is over. A sign-in the person keeps is put into each new one by the worker.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'

import { copyAddOn } from './add-on'
import { PersonBrowser, type BrowserDeps } from './person-browser'
import type { BrowserSettings } from './settings'

export interface Who { orgId: string; userId: string; jobId: string; /** The job the person started. Without it: this job alone. */ family?: string }
interface Place { who: Required<Who>; starting: Promise<PersonBrowser>; b: PersonBrowser | null }
/** Two names that could be read as one ("a|b"+"c", "a"+"b|c") must never give one browser. */
const keyOf = (w: Who): string => JSON.stringify([w.orgId, w.userId, w.family ?? w.jobId])

export class Browsers {
  private readonly open = new Map<string, Place>()
  private readonly addOn: string
  private readonly timer: NodeJS.Timeout
  private stopping = false
  private readonly since = Date.now()
  /** What became of each send, also after that person's browser was closed. No words from any page. */
  private readonly sent = new Map<string, { status: 'done' | 'failed' | 'unsure' }>()

  constructor(private readonly s: BrowserSettings, private readonly deps: BrowserDeps = {}) {
    mkdirSync(s.folder, { recursive: true })
    // Whatever a crash left behind goes first.
    for (const f of readdirSync(s.folder)) if (f.startsWith('person-') || f.startsWith('guard-')) rmSync(path.join(s.folder, f), { recursive: true, force: true })
    this.addOn = copyAddOn(mkdtempSync(path.join(s.folder, 'guard-')), s.forgeHosts)
    this.timer = setInterval(() => void this.tidy(), 15_000)
    this.timer.unref()
  }

  get size(): number { return this.open.size }

  remember(w: Who, id: string, hasEffect: boolean, o: { status: 'done' | 'failed' | 'unsure' }): void {
    if (!hasEffect) return
    this.sent.set(JSON.stringify([w.orgId, w.userId, id]), { status: o.status })
    for (const old of [...this.sent.keys()].slice(0, Math.max(0, this.sent.size - 5_000))) this.sent.delete(old)
  }
  /** Only for the person whose send it was. */
  did(w: Who, args: unknown): { known: { status: string; result: null } | null; upSince: number } {
    const s = this.sent.get(JSON.stringify([w.orgId, w.userId, String((args as { id?: unknown } | null)?.id ?? '')]))
    return { known: s ? { ...s, result: null } : null, upSince: this.since }
  }

  /** What is open, in names of jobs only. The worker asks, and says what of it is over. */
  list(): Array<{ orgId: string; userId: string; family: string; jobs: string[] }> {
    return [...this.open.values()].map(({ who, b }) => ({ orgId: who.orgId, userId: who.userId, family: who.family, jobs: [...(b?.jobs ?? [])] }))
  }
  private of(w: Pick<Who, 'orgId' | 'userId'>): Place[] { return [...this.open.values()].filter((p) => p.who.orgId === w.orgId && p.who.userId === w.userId) }

  /** Something is over: one job's page, the browser of a job with its helpers, or everything this person has open. */
  async end(w: Who, what: 'person' | 'family' | 'job'): Promise<void> {
    if (what === 'job') { await (await this.find(w))?.endJob(w.jobId); return }
    const over = what === 'person' ? this.of(w) : [this.open.get(keyOf(w))].filter((p) => p !== undefined)
    await Promise.all(over.map((p) => p.starting.then((b) => b.close('ended-by-forge'), () => {})))
  }

  /** This job's browser when it is open; never starts one. */
  async find(w: Who): Promise<PersonBrowser | null> {
    const b = await this.open.get(keyOf(w))?.starting.catch(() => null)
    return b && !b.closed ? b : null
  }

  /** This job's browser, started when needed. Null when all places are taken. */
  async get(w: Who): Promise<PersonBrowser | null> {
    const key = keyOf(w)
    const there = this.open.get(key)
    if (there) return there.starting
    if (this.stopping) return null
    const most = this.s.limits.browsers
    // One person with many jobs leaves a place for the others.
    const own = Math.max(1, most - 1)
    if (this.of(w).length >= own && !(await this.makeRoom(this.of(w), () => this.of(w).length < own))) return null
    if (this.open.size >= most && !(await this.makeRoom([...this.open.values()], () => this.open.size < most))) return null
    // Another command of the same person may have started one while room was made.
    const again = this.open.get(key)
    if (again) return again.starting
    const folder = mkdtempSync(path.join(this.s.folder, 'person-'))
    const starting: Promise<PersonBrowser> = PersonBrowser.start(this.s, this.addOn, folder, () => { if (this.open.get(key) === place) this.open.delete(key) }, this.deps)
    const place: Place = { who: { orgId: w.orgId, userId: w.userId, jobId: w.jobId, family: w.family ?? w.jobId }, starting, b: null }
    this.open.set(key, place)
    starting.then((b) => { place.b = b }, () => { if (this.open.get(key) === place) this.open.delete(key); rmSync(folder, { recursive: true, force: true }) })
    return starting
  }

  /** The browser unused for longest gives its place, if it was quiet for a minute. */
  private async makeRoom(among: readonly Place[], isRoom: () => boolean): Promise<boolean> {
    const all = (await Promise.all(among.map((p) => p.starting.catch(() => null)))).filter((b): b is PersonBrowser => b !== null && !b.closed)
    const quiet = all.filter((b) => b.mayGo()).sort((a, b) => a.lastUsed - b.lastUsed)[0]
    if (!quiet) return isRoom()
    await quiet.close('place-needed')
    return true
  }

  async tidy(now = Date.now()): Promise<number> {
    let closed = 0
    for (const p of [...this.open.values()]) {
      const b = await p.starting.catch(() => null)
      if (b && !b.closed && !b.busy && now > b.quietUntil) { await b.close('not-used'); closed++ }
    }
    return closed
  }

  async stop(): Promise<void> {
    this.stopping = true
    clearInterval(this.timer)
    await Promise.all([...this.open.values()].map((p) => p.starting.then((b) => b.close('program-stops'), () => {})))
    rmSync(path.dirname(this.addOn), { recursive: true, force: true })
  }
}
