// Many jobs at once, each in a lane of its own: a separate process with its own copy of an empty database. So no job can
// see or slow another, and a lane that dies costs one job, not the exam.
import { fork, type ChildProcess } from 'node:child_process'
import path from 'node:path'

import { PrismaClient } from '@prisma/client'

import { freshDatabase, PG_URL, type TestDb } from '../../integration/coworkers/harness'
import type { Task } from './lane'

export type Answer<T> = { line: T } | { error: string }
interface Open { child: ChildProcess; url: string; wait: Map<number, (a: Answer<unknown>) => void> }

export class Lanes {
  private lanes: Open[] = []
  private made: string[] = []
  private no = 0
  private constructor(private readonly base: TestDb, private readonly admin: PrismaClient) {}

  static async open(n: number): Promise<Lanes> {
    const base = await freshDatabase({ withForge: true })
    // A database can only be copied while nobody uses it.
    await base.prisma.$disconnect()
    const l = new Lanes(base, new PrismaClient({ datasourceUrl: PG_URL }))
    try { for (let i = 0; i < n; i++) l.lanes.push(await l.start(await l.copy())) } catch (e) { await l.close(); throw e }
    return l
  }

  private async copy(): Promise<string> {
    const from = new URL(this.base.url).pathname.slice(1)
    const name = `${from}_${this.made.length}`
    await this.admin.$executeRawUnsafe(`CREATE DATABASE "${name}" TEMPLATE "${from}"`)
    this.made = [...this.made, name]
    return this.base.url.replace(`/${from}`, `/${name}`).replace('connection_limit=20', 'connection_limit=6')
  }

  private async start(url: string): Promise<Open> {
    const child = fork(path.resolve('tests/coworkers-lab/exam/lane.ts'), [url], { execArgv: ['--import', 'tsx'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
    const lane: Open = { child, url, wait: new Map() }
    let last = ''
    child.stderr!.on('data', (d) => { last = (last + String(d)).slice(-1500) })
    await new Promise<void>((ready, bad) => {
      child.once('exit', (code) => bad(new Error(`a lane did not start (${code}): ${last}`)))
      child.on('message', (m: { ready?: true; no?: number } & Partial<{ line: unknown; error: string }>) => {
        if (m.ready) return ready()
        const done = lane.wait.get(m.no!)
        lane.wait.delete(m.no!)
        done?.(m.error === undefined ? { line: m.line } : { error: m.error })
      })
    })
    child.once('exit', (code) => { for (const done of lane.wait.values()) done({ error: `the lane died (${code}): ${last}` }); lane.wait.clear() })
    return lane
  }

  /** Answers in the order of the tasks. */
  async all<T>(tasks: readonly Task[], heard?: (done: number, of: number) => void): Promise<Array<Answer<T>>> {
    const out: Array<Answer<T>> = new Array(tasks.length)
    let next = 0
    let done = 0
    await Promise.all(this.lanes.map(async (_l, i) => {
      for (let k = next++; k < tasks.length; k = next++) {
        out[k] = await this.one<T>(i, tasks[k]!)
        heard?.(++done, tasks.length)
      }
    }))
    return out
  }

  private async one<T>(i: number, task: Task): Promise<Answer<T>> {
    if (this.lanes[i]!.child.exitCode !== null || !this.lanes[i]!.child.connected) this.lanes[i] = await this.start(this.lanes[i]!.url)
    const lane = this.lanes[i]!
    const no = ++this.no
    return new Promise((r) => { lane.wait.set(no, r as (a: Answer<unknown>) => void); lane.child.send({ no, task }) })
  }

  /** For a task that needs an untouched database. */
  async alone<T>(task: Task): Promise<Answer<T>> {
    this.lanes.push(await this.start(await this.copy()))
    const i = this.lanes.length - 1
    try { return await this.one<T>(i, task) } finally { await this.stop(this.lanes.pop()!) }
  }

  private async stop(l: Open): Promise<void> {
    if (l.child.exitCode !== null) return
    const gone = new Promise((r) => l.child.once('exit', r))
    l.child.kill()
    await gone
  }
  async close(): Promise<void> {
    await Promise.all(this.lanes.map((l) => this.stop(l)))
    for (const n of this.made) await this.admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${n}" WITH (FORCE)`)
    await this.admin.$disconnect()
    await this.base.close()
  }
}
