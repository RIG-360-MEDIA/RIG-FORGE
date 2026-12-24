// Many jobs at once, each in a lane of its own: a separate process with its own copy of an empty database. So no job can
// see or slow another, and a lane that dies costs one job, not the exam.
import { fork, type ChildProcess } from 'node:child_process'
import path from 'node:path'

import { PrismaClient } from '@prisma/client'

import type { ModelCaller } from '../../../lib/coworkers/model-door'
import { freshDatabase, PG_URL, type TestDb } from '../../integration/coworkers/harness'
import type { Task } from './lane'

export type Answer<T> = { line: T } | { error: string }
interface Open { child: ChildProcess; url: string; wait: Map<number, (a: Answer<unknown>) => void> }

/** Who carries out the tasks of the exam: many programs beside each other (here), or one (inside.ts). */
export interface Sitters {
  /** Answers in the order of the tasks. */
  all: <T>(tasks: readonly Task[], heard?: (done: number, of: number) => void) => Promise<Array<Answer<T>>>
  /** For a task that needs an untouched database. */
  alone: <T>(task: Task) => Promise<Answer<T>>
  /** Questions to the model outside a job, `of` of them. */
  direct: <T>(what: string, of: number, call: ModelCaller, run: (call: ModelCaller) => Promise<T>) => Promise<T>
  close: () => Promise<void>
}

/** Copies of one empty database. It can only be copied while nobody uses it. */
export class Copies {
  private made: string[] = []
  private constructor(private readonly base: TestDb, private readonly admin: PrismaClient) {}
  static async open(): Promise<Copies> {
    const base = await freshDatabase({ withForge: true })
    await base.prisma.$disconnect()
    return new Copies(base, new PrismaClient({ datasourceUrl: PG_URL }))
  }
  /** The name that all its databases begin with. Printed, so that a run that was cut off can be tidied up. */
  get name(): string { return new URL(this.base.url).pathname.slice(1) }
  async make(lines: number): Promise<string> {
    const from = new URL(this.base.url).pathname.slice(1)
    const name = `${from}_${this.made.length}`
    await this.admin.$executeRawUnsafe(`CREATE DATABASE "${name}" TEMPLATE "${from}"`)
    this.made = [...this.made, name]
    return this.base.url.replace(`/${from}`, `/${name}`).replace('connection_limit=20', `connection_limit=${lines}`)
  }
  async close(): Promise<void> {
    for (const n of this.made) await this.admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${n}" WITH (FORCE)`)
    await this.admin.$disconnect()
    await this.base.close()
  }
}

export class Lanes implements Sitters {
  private lanes: Open[] = []
  private no = 0
  private constructor(private readonly copies: Copies) {}

  static async open(n: number): Promise<Lanes> {
    const l = new Lanes(await Copies.open())
    try { for (let i = 0; i < n; i++) l.lanes.push(await l.start(await l.copies.make(6))) } catch (e) { await l.close(); throw e }
    return l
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
    this.lanes.push(await this.start(await this.copies.make(6)))
    const i = this.lanes.length - 1
    try { return await this.one<T>(i, task) } finally { await this.stop(this.lanes.pop()!) }
  }

  /** Here each start is a whole exam, so nothing is kept. */
  async direct<T>(_what: string, _of: number, call: ModelCaller, run: (call: ModelCaller) => Promise<T>): Promise<T> { return run(call) }

  private async stop(l: Open): Promise<void> {
    if (l.child.exitCode !== null) return
    const gone = new Promise((r) => l.child.once('exit', r))
    l.child.kill()
    await gone
  }
  async close(): Promise<void> {
    await Promise.all(this.lanes.map((l) => this.stop(l)))
    await this.copies.close()
  }
}
