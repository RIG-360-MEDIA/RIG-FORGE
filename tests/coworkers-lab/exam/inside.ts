// All lanes in one program, for the owner's own model: it can only be reached on his computer, which must stay light. The
// lanes still have a database each. Before each part the machine is asked if it is on. When it goes off, what was at work is
// dropped, the exam stops, and a second start goes on where this one stopped (so-far.ts).
import { PrismaClient } from '@prisma/client'

import { prismaCoworkerDb } from '../../../lib/coworkers/db'
import { ModelFault, type ModelCaller } from '../../../lib/coworkers/model-door'
import { SLEPT_MS, watchClock } from './awake'
import { carry, type Task } from './lane'
import { Copies, type Answer, type Sitters } from './lanes'
import { markDown, watched } from './line-down'
import type { RealModel } from './model'
import type { Lane } from './one'
import { keyOf, type SoFar } from './so-far'

const TRIES = 3
/** The database is on another computer, where each word takes a tenth of a second. The 20 seconds of the real worker, which sits beside its own, would be over in the middle of a step. */
const patient = (p: PrismaClient): Pick<PrismaClient, '$transaction' | '$queryRawUnsafe'> => ({ $queryRawUnsafe: p.$queryRawUnsafe.bind(p) as PrismaClient['$queryRawUnsafe'], $transaction: ((run: Parameters<PrismaClient['$transaction']>[0]) => p.$transaction(run as never, { maxWait: 120_000, timeout: 180_000 })) as unknown as PrismaClient['$transaction'] })
/** Not a result: the machine is off, or the exam lost its database. The same command goes on later. */
export class StoppedEarly extends Error {
  gate = ''
  constructor(readonly why: string, readonly done: number, readonly of: number) { super(why) }
  get words(): string { return `${this.why}\nSo ${this.done} of ${this.of} done${this.gate ? ` in "${this.gate}"` : ''}. Start the same command again later: it goes on from here, and nothing that is finished is done twice.` }
}

/** The far database has room for 200 at once, for all of us: three for each job, not more. */
export function throughPort(url: string, ports: readonly number[], lane: number): string {
  if (ports.length === 0) return url
  const u = new URL(url)
  u.port = String(ports[lane % ports.length])
  return u.toString()
}

type Own = RealModel & { own: NonNullable<RealModel['own']> }
type Room = Lane & { prisma: PrismaClient }
const asks = (t: Task): boolean => 'worker' in t && t.worker === 'model'

export class InsideLanes implements Sitters {
  private readonly free: Room[] = []
  private readonly all_: Room[] = []
  private readonly wait: Array<(r: Room) => void> = []
  private constructor(private readonly copies: Copies, private readonly model: Own, private readonly soFar: SoFar, private readonly sit: typeof carry, private readonly clock: typeof watchClock) {}

  /** `sit` and `clock` only for tests. `ports`: more ways to the same database, shared out over the lanes. */
  static async open(n: number, model: Own, soFar: SoFar, o: { sit?: typeof carry; clock?: typeof watchClock; ports?: readonly number[] } = {}): Promise<InsideLanes> {
    const l = new InsideLanes(await Copies.open(), model, soFar, o.sit ?? carry, o.clock ?? watchClock)
    try { for (let i = 0; i < n; i++) l.add(throughPort(await l.copies.make(3), o.ports ?? [], i)) } catch (e) { await l.close(); throw e }
    return l
  }
  get databases(): string { return this.copies.name }
  private add(url: string): void {
    const prisma = new PrismaClient({ datasourceUrl: url })
    const room: Room = { prisma, restMs: 400, db: prismaCoworkerDb(patient(prisma)), q: <T>(s: string, ...p: unknown[]): Promise<T[]> => prisma.$queryRawUnsafe<T[]>(s, ...p) }
    this.free.push(room)
    this.all_.push(room)
  }
  private take(): Promise<Room> { const r = this.free.shift(); return r ? Promise.resolve(r) : new Promise((ok) => this.wait.push(ok)) }
  private give(r: Room): void { const next = this.wait.shift(); if (next) next(r); else this.free.push(r) }

  private async mustBeOn(done: number, of: number): Promise<void> {
    const s = await this.model.own.state()
    if (!s.on) throw new StoppedEarly(s.why, done, of)
  }

  async all<T>(tasks: readonly Task[], heard?: (done: number, of: number) => void): Promise<Array<Answer<T>>> {
    const keys = tasks.map(keyOf)
    const out: Array<Answer<T> | undefined> = keys.map((k) => (this.soFar.has(k) ? { line: this.soFar.get<T>(k) } : undefined))
    const left = tasks.map((_t, i) => i).filter((i) => !out[i])
    let done = tasks.length - left.length
    if (left.some((i) => asks(tasks[i]!))) await this.mustBeOn(done, tasks.length)
    let over: string | null = null
    let broke: unknown = null
    const work = async (): Promise<void> => {
      for (let i = over || broke ? undefined : left.shift(); i !== undefined; i = over || broke ? undefined : left.shift()) {
        const room = await this.take()
        try {
          const r = await this.once<T>(room, tasks[i]!)
          if ('over' in r) { over ??= r.over; return }
          // An exam that broke here says nothing about the model, so it is not kept: a second start tries it again.
          if ('line' in r) this.soFar.put(keys[i]!, r.line)
          out[i] = r
          done++
          heard?.(done, tasks.length)
        } catch (e) { broke ??= e } finally { this.give(room) }
      }
    }
    await Promise.all(this.all_.map(work))
    if (broke) throw broke
    if (over) throw new StoppedEarly(over, done, tasks.length)
    return out as Array<Answer<T>>
  }

  private async once<T>(room: Room, task: Task): Promise<Answer<T> | { over: string }> {
    for (let n = 0; n < TRIES; n++) {
      const clock = this.clock()
      const r = await watched(() => this.sit(room, task, this.model))
      // Sat again from the start: this computer slept in the middle of it.
      if (clock.end() > SLEPT_MS) continue
      if (r.down === null && r.error === null) return { line: r.got as T }
      if (r.down === null) {
        if (!(await room.q('SELECT 1').then(() => true, () => false))) return { over: 'The database of the exam does not answer any more.' }
        return { error: String(r.error instanceof Error ? r.error.stack ?? r.error.message : r.error).slice(0, 1500) }
      }
      // It was only a hiccup when the machine says that it is on. Then the task is sat again from the start.
      const s = await this.model.own.state()
      if (!s.on) return { over: s.why }
    }
    return { over: `The machine says that it is on, but the same task lost it ${TRIES} times, or this computer slept in the middle of it.` }
  }

  async alone<T>(task: Task): Promise<Answer<T>> { return (await this.all<T>([task]))[0]! }

  /** Questions outside a job: each answer is kept by its exact words. */
  async direct<T>(what: string, of: number, call: ModelCaller, run: (call: ModelCaller) => Promise<T>): Promise<T> {
    for (let n = 0; n < TRIES; n++) {
      let done = 0
      let first: Promise<{ on: true } | { on: false; why: string }> | null = null
      const kept: ModelCaller = async (row, ask, signal) => {
        const key = keyOf([what, ask.messages, ask.tools, ask.maxOutput, ask.think])
        if (!this.soFar.has(key)) {
          const s = await (first ??= this.model.own.state())
          if (!s.on) { markDown(s.why); throw new ModelFault('away', s.why) }
          this.soFar.put(key, await call(row, ask, signal))
        }
        done++
        return this.soFar.get(key)
      }
      const r = await watched(() => run(kept))
      if (r.down === null && r.error === null) return r.got as T
      if (r.down === null) throw r.error
      await this.mustBeOn(done, of)
    }
    throw new StoppedEarly(`The machine says that it is on, but it was lost ${TRIES} times.`, this.soFar.size, this.soFar.size)
  }

  async close(): Promise<void> {
    await Promise.all(this.all_.map((r) => r.prisma.$disconnect()))
    await this.copies.close()
  }
}
