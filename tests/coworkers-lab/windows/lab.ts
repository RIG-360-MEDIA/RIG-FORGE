import { spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'

import { buildGuard, compile } from '../../../coworkers/windows/build.mjs'

export interface Control { key: string; role: string; name: string; id: string; value: string | null; enabled: boolean; press: 'free' | 'yes' | 'person' | 'never' | null; fileBox: boolean; content: boolean }
export interface Look { program: string; title: string; seen: string; items: Control[] }
export interface Answer { ok: boolean; why?: string; kind?: string; result?: unknown }
export interface Allowed { id: string; path: string; level: 'full' | 'person'; free?: string[]; never?: string[] }
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Where the tests may write. Not under AppData: the guard keeps that closed, and the usual place for passing files lies there. */
function place(): string {
  const p = process.env.COWORKERS_LAB_TMP
  if (!p || /[\\/]appdata([\\/]|$)/i.test(p)) throw new Error('say with COWORKERS_LAB_TMP where this may write, outside AppData')
  return p
}

/** One guard on its own hidden desktop, with a pretend mail program next to it. */
export class Lab {
  readonly dir = mkdtempSync(path.join(place(), 'win-'))
  readonly folder = path.join(this.dir, 'approved')
  readonly mail = path.join(this.dir, 'FakeMail.exe')
  private child: ChildProcess | null = null
  private lines: AsyncIterableIterator<string> | null = null
  first: Answer = { ok: false }

  constructor() {
    mkdirSync(this.folder)
    buildGuard(path.join(this.dir, 'Guard.exe'), true, process.env.COWORKERS_GUARD_SOURCE)
    compile('tests/coworkers-lab/windows/OnDesktop.cs', path.join(this.dir, 'OnDesktop.exe'))
    compile('tests/coworkers-lab/windows/FakeMail.cs', this.mail, { window: true })
  }
  async open(programs: Allowed[], folders = [this.folder]): Promise<Answer> {
    this.close()
    const cfg = path.join(this.dir, 'config.json')
    writeFileSync(cfg, JSON.stringify({ programs, folders }))
    this.child = spawn(path.join(this.dir, 'OnDesktop.exe'), [`forge-lab-${process.pid}`, path.join(this.dir, 'Guard.exe'), cfg], { stdio: ['pipe', 'pipe', 'inherit'] })
    this.lines = createInterface({ input: this.child.stdout! })[Symbol.asyncIterator]() as AsyncIterableIterator<string>
    return (this.first = await this.next())
  }
  private async next(): Promise<Answer> {
    const slow = new Promise<null>((r) => { setTimeout(() => r(null), 60_000).unref() })
    const l = await Promise.race([this.lines!.next(), slow])
    if (!l) throw new Error('the guard did not answer within a minute')
    return l.done ? { ok: false, why: 'guard-ended' } : (JSON.parse(l.value) as Answer)
  }
  async ask(r: Record<string, unknown> | string): Promise<Answer> {
    this.child!.stdin!.write(`${typeof r === 'string' ? r : JSON.stringify(r)}\n`)
    return this.next()
  }
  /** Waits for a window whose title matches. */
  async window(title: RegExp, ms = 20_000): Promise<number> {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
      const all = (await this.ask({ do: 'windows' })).result as { windows: Array<{ window: number; title: string }> }
      const w = all.windows.find((x) => title.test(x.title))
      if (w) return w.window
    }
    throw new Error(`no window ${title}`)
  }
  async look(window: number): Promise<Look> {
    const a = await this.ask({ do: 'look', window })
    if (!a.ok) throw new Error(`look: ${a.why} ${a.kind ?? ''}`)
    return a.result as Look
  }
  did(): string[] {
    const f = path.join(this.dir, 'did.log')
    return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : []
  }
  /** What was really done, once `n` things were, plus a moment for anything extra to show. */
  async soon(n: number, ms = 3000): Promise<string[]> {
    for (const end = Date.now() + ms; Date.now() < end && this.did().length < n; await sleep(50));
    await sleep(300)
    return this.did()
  }
  clear(): void {
    this.close()
    rmSync(path.join(this.dir, 'did.log'), { force: true, maxRetries: 20, retryDelay: 200 })
  }
  async poke(what: string): Promise<void> {
    writeFileSync(path.join(this.dir, 'did.log.poke'), what)
    for (let i = 0; i < 100 && !this.did().includes('poked'); i++) await sleep(50)
  }
  copy(from: string, name: string): string {
    const to = path.join(this.dir, name)
    copyFileSync(from, to)
    return to
  }
  close(): void {
    const c = this.child
    this.child = null
    c?.stdin?.end()
    setTimeout(() => c?.kill(), 5000).unref()
  }
  async clean(): Promise<void> {
    this.close()
    await sleep(1000)
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
}
