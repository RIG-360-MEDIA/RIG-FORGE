/**
 * The browser of one job of one person, and of its helpers: one Chromium, one passing profile, one filter. Never shared with
 * anyone else, in this firm or another, nor with another job of the same person. Commands of one job run one after another; the same command asked twice is done once.
 */
import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { chromium, type BrowserContext, type Worker } from '@playwright/test'

import { startFilter, type Filter, type FilterDeps } from './filter'
import { memoryOf, partsOf } from './memory'
import type { BrowserSettings } from './settings'
import { putSignIn, type SignIn } from './sign-ins'

export interface Command { id: string; what: string; args: unknown; hasEffect: boolean }
export interface Outcome { status: 'done' | 'failed' | 'unsure'; result: unknown }
export interface BrowserDeps extends FilterDeps {
  /** Tests only: more words for Chromium's start line. */
  extraArgs?: readonly string[]
  /** Told when a command broke for a reason nobody foresaw. It may log what kind and where, never the message: that can hold words of a page. */
  onError?: (part: string, e: unknown) => void
}

const REMEMBER = 500
const CLOSE_MS = 5_000
const HOLD_MS = 2 * 60 * 60_000
const HANDS_MS = 20_000
/** Where Chromium finds the filter in a network of its own. Nothing else stands there, so any number will do. */
const WAY_PORT = 3128
export const VIEW = { width: 1280, height: 800 }

/** Nothing of this program's surroundings goes to Chromium, so nothing in it can be read by a page that breaks out of its tab. */
function cleanEnv(home: string): Record<string, string> {
  const keep = ['PATH', 'LANG', 'LD_LIBRARY_PATH', 'FONTCONFIG_FILE', 'FONTCONFIG_PATH', 'SystemRoot', 'windir', 'TEMP', 'TMP', 'LOCALAPPDATA', 'PROGRAMFILES']
  return { ...Object.fromEntries(keep.flatMap((k) => (process.env[k] ? [[k, process.env[k] as string]] : []))), HOME: home }
}

/** A start line for Chromium that first gives it a network of its own. Playwright takes one file, so it is written into the passing folder. */
function startWithin(folder: string, socket: string): string {
  const word = (w: string): string => `'${w.replace(/'/g, `'\\''`)}'`
  const file = path.join(folder, 'start')
  writeFileSync(file, `#!/bin/sh\nexec /usr/bin/python3 -I ${[path.resolve('coworkers/browser/own-net.py'), String(WAY_PORT), socket, chromium.executablePath()].map(word).join(' ')} "$@"\n`, { mode: 0o700 })
  return file
}

export class PersonBrowser {
  lastUsed = Date.now()
  readonly startedAt = Date.now()
  closed: string | null = null
  /** A page waits for the person's yes: this browser is not closed for being quiet. */
  heldUntil = 0
  /** The person has the wheel here: when they last touched it, or their window last looked. Zero: they do not drive. */
  driven = 0
  /** Jobs whose page asks for a sign-in, a code or a robot check. The person may come an hour later to do it, so quiet alone does not close it. */
  private readonly forPerson = new Map<string, number>()
  /** Someone is or was signed in here, so what it shows may be private. */
  personal = false
  /** The jobs that gave it a command and are not over. */
  readonly jobs = new Set<string>()
  /** How often a job was ended here. What was asked before that is not begun any more. */
  private readonly ends = new Map<string, number>()
  private heldBy = ''
  private wentAway: (why: string) => void = () => {}
  private readonly gone = new Promise<string>((r) => { this.wentAway = r })
  private readonly done = new Map<string, Promise<Outcome>>()
  private readonly lines = new Map<string, Promise<unknown>>()
  private watch: NodeJS.Timeout | null = null

  private constructor(private readonly s: BrowserSettings, readonly profile: string, readonly ctx: BrowserContext, readonly guard: Worker, readonly filter: Filter, private readonly onClosed: () => void) {}

  static async start(s: BrowserSettings, addOn: string, folder: string, onClosed: () => void, deps: BrowserDeps = {}): Promise<PersonBrowser> {
    const socket = s.ownNetwork ? path.join(folder, 'way') : undefined
    const filter = await startFilter({ forgeHosts: s.forgeHosts, ...(socket ? { socket } : {}), limits: { connections: s.limits.connections, bytes: s.limits.dataMb * 1024 * 1024, idleMs: 60_000 } }, deps)
    const profile = path.join(folder, 'profile')
    try {
      const ctx = await chromium.launchPersistentContext(profile, {
        channel: 'chromium', ...(socket ? { executablePath: startWithin(folder, socket) } : {}), headless: true, chromiumSandbox: s.sandbox, viewport: VIEW, locale: s.language, timezoneId: s.timeZone, env: cleanEnv(folder),
        // Files are handed over by the guard. Nothing is ever written to this machine by a page.
        acceptDownloads: false,
        args: [
          `--disable-extensions-except=${addOn}`, `--load-extension=${addOn}`,
          // Everything through the filter, also this machine's own names. Chromium itself looks up no names at all.
          `--proxy-server=http://127.0.0.1:${socket ? WAY_PORT : filter.port}`, '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
          // Ways out that do not use the web's normal road.
          '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp', '--no-pings', '--disable-shared-workers',
          '--disable-background-networking', '--disable-component-update', '--disable-domain-reliability', '--disable-sync', '--disable-breakpad', '--disable-print-preview',
          '--disk-cache-size=52428800', '--js-flags=--max-old-space-size=512', ...(deps.extraArgs ?? []),
        ],
      })
      // The guard answers "are you sure?" boxes. Without this line Playwright would say no to each of them first.
      ctx.on('dialog', () => {})
      const guard = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 20_000 }))
      await guard.evaluate(() => (globalThis as unknown as { forgeOwn: { ready: () => Promise<boolean> } }).forgeOwn.ready())
      const b = new PersonBrowser(s, profile, ctx, guard, filter, onClosed)
      ctx.on('close', () => void b.close('browser-stopped'))
      b.watch = setInterval(() => b.look(), 3_000)
      return b
    } catch (e) {
      await filter.close()
      kill(profile)
      throw e
    }
  }

  /** Too much memory or too long: closed, so one page cannot take the whole machine. */
  private look(): void {
    const mb = memoryOf(this.profile)
    if (mb !== null && mb > this.s.limits.memoryMb) void this.close('too-much-memory')
    else if (Date.now() - this.startedAt > this.s.limits.hours * 3_600_000) void this.close('open-too-long')
  }

  get busy(): boolean { return this.lines.size > 0 }

  run(jobId: string, c: Command): Promise<Outcome> {
    this.lastUsed = Date.now()
    const before = this.done.get(c.id)
    if (before) return before
    this.jobs.add(jobId)
    const turn = this.ends.get(jobId) ?? 0
    const mine = (this.lines.get(jobId) ?? Promise.resolve()).then((): Outcome | Promise<Outcome> => ((this.ends.get(jobId) ?? 0) === turn ? this.perform(jobId, c) : { status: 'failed', result: { why: 'job-ended' } }))
    const line = mine.catch(() => {}).then(() => { this.lastUsed = Date.now(); if (this.lines.get(jobId) === line) this.lines.delete(jobId) })
    this.lines.set(jobId, line)
    this.done.set(c.id, mine)
    for (const old of [...this.done.keys()].slice(0, Math.max(0, this.done.size - REMEMBER))) this.done.delete(old)
    return mine
  }

  private async perform(jobId: string, c: Command): Promise<Outcome> {
    const lost = (why: string): Outcome => ({ status: c.hasEffect ? 'unsure' : 'failed', result: { why } })
    if (this.closed) return { status: 'failed', result: { why: 'browser-was-closed' } }
    const late = new Promise<Outcome>((r) => setTimeout(() => r(lost('took-too-long')), this.s.limits.commandSeconds * 1000).unref())
    const work = this.guard.evaluate(([what, args, effect, job]) => (globalThis as unknown as { forgeOwn: { perform: (...a: unknown[]) => Promise<unknown> } }).forgeOwn.perform(what, args, effect, job), [c.what, c.args, c.hasEffect, jobId] as const)
      .then((o) => o as Outcome, () => lost(this.closed ?? 'browser-stopped'))
      .then((o) => { this.hold(jobId, c.what, o); return o })
    return Promise.race([work, late, this.gone.then(lost)])
  }

  private hold(jobId: string, what: string, o: Outcome): void {
    if (o.status === 'done' && what === 'site.ready') { this.heldUntil = Date.now() + HOLD_MS; this.heldBy = jobId }
    else if (what === 'site.send') this.heldUntil = 0
    const page = (o.result ?? {}) as { password?: unknown; code?: unknown; robot?: unknown }
    if (page.password === true || page.code === true || page.robot === true) this.forPerson.set(jobId, Date.now() + HOLD_MS)
    else if (typeof page.password === 'boolean' || what === 'site.close') this.forPerson.delete(jobId)
  }

  /** This job is over, others in here go on: its page closes, and a look or a press under way ends at once. */
  async endJob(jobId: string): Promise<void> {
    this.ends.set(jobId, (this.ends.get(jobId) ?? 0) + 1)
    this.jobs.delete(jobId)
    this.forPerson.delete(jobId)
    if (this.heldBy === jobId) this.heldUntil = 0
    await this.hands('close', { job: jobId })
  }

  /** Until when being quiet is no reason to close it. It still gives its place when another person needs one, unless a card waits. */
  get quietUntil(): number { return Math.max(this.heldUntil, this.driven + this.s.limits.idleMinutes * 60_000, this.lastUsed + this.s.limits.idleMinutes * 60_000, ...this.forPerson.values()) }

  /** When it will be closed if nothing happens any more. No browser is open for longer than its hours, whoever uses it. */
  get closesAt(): number { return Math.min(this.quietUntil, this.startedAt + this.s.limits.hours * 3_600_000) }

  /** May another person have this place? Not while a card waits, and not from under the hands of somebody who drives. */
  mayGo(now = Date.now()): boolean { return !this.busy && now > this.heldUntil && now - this.lastUsed > (this.driven > 0 ? this.s.limits.idleMinutes * 60_000 : 60_000) }

  /** The live picture and the person's hands. They never wait behind a command of the coworker. */
  hands(what: string, args: unknown): Promise<{ ok: true; result: unknown } | { ok: false; why: string }> {
    const late = new Promise<{ ok: false; why: string }>((r) => setTimeout(() => r({ ok: false, why: 'took-too-long' }), HANDS_MS).unref())
    const work = this.guard.evaluate(([w, a]) => (globalThis as unknown as { forgeOwn: { hands: (...x: unknown[]) => Promise<unknown> } }).forgeOwn.hands(w, a), [what, args] as const)
      .then((r) => r as { ok: true; result: unknown }, () => ({ ok: false as const, why: this.closed ?? 'browser-stopped' }))
    return Promise.race([work, late])
  }

  /** Once in the life of this browser: what the site has changed since then is newer than what was kept. */
  private readonly signedIn = new Set<string>()
  async signIn(s: SignIn): Promise<void> {
    if (this.signedIn.has(s.site)) return
    this.signedIn.add(s.site)
    this.personal = true
    await putSignIn(this.ctx, s)
  }

  async close(why: string): Promise<void> {
    if (this.closed) return
    this.closed = why
    this.wentAway(why)
    if (this.watch) clearInterval(this.watch)
    this.onClosed()
    await Promise.race([this.ctx.close().catch(() => {}), new Promise((r) => setTimeout(r, CLOSE_MS).unref())])
    await this.filter.close()
    kill(this.profile)
    // The profile holds sign-ins of the moment: nothing of it stays behind.
    rmSync(path.dirname(this.profile), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

/** Only processes that carry this very profile folder in their start line, and what they started. */
function kill(profile: string): void {
  for (const pid of partsOf(profile)) { try { process.kill(pid, 'SIGKILL') } catch { /* already gone */ } }
}
