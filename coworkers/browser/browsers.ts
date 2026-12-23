/** All open browsers: one per firm and person, not more than the machine can carry, closed when nobody uses them. */
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'

import { copyAddOn } from './add-on'
import { PersonBrowser, type BrowserDeps } from './person-browser'
import type { BrowserSettings } from './settings'

export interface Who { orgId: string; userId: string; jobId: string }
/** Two names that could be read as one ("a|b"+"c", "a"+"b|c") must never give one browser. */
const keyOf = (w: Who): string => JSON.stringify([w.orgId, w.userId])

export class Browsers {
  private readonly open = new Map<string, Promise<PersonBrowser>>()
  private readonly addOn: string
  private readonly timer: NodeJS.Timeout
  private stopping = false

  constructor(private readonly s: BrowserSettings, private readonly deps: BrowserDeps = {}) {
    mkdirSync(s.folder, { recursive: true })
    // Whatever a crash left behind goes first.
    for (const f of readdirSync(s.folder)) if (f.startsWith('person-') || f.startsWith('guard-')) rmSync(path.join(s.folder, f), { recursive: true, force: true })
    this.addOn = copyAddOn(mkdtempSync(path.join(s.folder, 'guard-')), s.forgeHosts)
    this.timer = setInterval(() => void this.tidy(), 15_000)
    this.timer.unref()
  }

  get size(): number { return this.open.size }

  /** The person's browser when it is open; never starts one. */
  async find(w: Who): Promise<PersonBrowser | null> {
    const b = await this.open.get(keyOf(w))?.catch(() => null)
    return b && !b.closed ? b : null
  }

  /** The person's browser, started when needed. Null when all places are taken. */
  async get(w: Who): Promise<PersonBrowser | null> {
    const key = keyOf(w)
    const there = this.open.get(key)
    if (there) return there
    if (this.stopping) return null
    if (this.open.size >= this.s.limits.browsers && !(await this.makeRoom())) return null
    // Another command of the same person may have started one while room was made.
    const again = this.open.get(key)
    if (again) return again
    const folder = mkdtempSync(path.join(this.s.folder, 'person-'))
    const starting: Promise<PersonBrowser> = PersonBrowser.start(this.s, this.addOn, folder, () => { if (this.open.get(key) === starting) this.open.delete(key) }, this.deps)
    this.open.set(key, starting)
    starting.catch(() => { if (this.open.get(key) === starting) this.open.delete(key); rmSync(folder, { recursive: true, force: true }) })
    return starting
  }

  /** The browser unused for longest gives its place, if it was quiet for a minute. */
  private async makeRoom(): Promise<boolean> {
    const all = (await Promise.all([...this.open.values()].map((p) => p.catch(() => null)))).filter((b): b is PersonBrowser => b !== null && !b.closed)
    const quiet = all.filter((b) => !b.busy && Date.now() - b.lastUsed > 60_000).sort((a, b) => a.lastUsed - b.lastUsed)[0]
    if (!quiet) return this.open.size < this.s.limits.browsers
    await quiet.close('place-needed')
    return true
  }

  async tidy(now = Date.now()): Promise<number> {
    let closed = 0
    for (const p of [...this.open.values()]) {
      const b = await p.catch(() => null)
      if (b && !b.closed && !b.busy && now - b.lastUsed > this.s.limits.idleMinutes * 60_000) { await b.close('not-used'); closed++ }
    }
    return closed
  }

  async stop(): Promise<void> {
    this.stopping = true
    clearInterval(this.timer)
    await Promise.all([...this.open.values()].map((p) => p.then((b) => b.close('program-stops'), () => {})))
    rmSync(path.dirname(this.addOn), { recursive: true, force: true })
  }
}
