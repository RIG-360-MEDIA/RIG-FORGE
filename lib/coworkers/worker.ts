/** The separate program that carries jobs out. The web app only stores what a person asked for and said yes to. */
import type { CoworkerDb } from './db'
import type { Gate } from './gate'
import type { ModelDoor } from './model-door'
import type { Runner } from './runner'

export interface WorkerConfig {
  db: CoworkerDb
  gate: Gate
  door: ModelDoor
  runner: Runner
  /** Jobs that start by themselves. */
  schedules?: { startDue(): Promise<number> }
  /** Looks again, watches over what goes on by itself. */
  standing?: () => Promise<void>
  /** Looks at watched pages, folders and mail. It does not keep the worker waiting. */
  watcher?: { kick(): void }
  /** What memory needs done: forgotten things wiped, finished jobs summed up. */
  memory?: () => Promise<void>
  /** Small tidying, once an hour. */
  tidy?: () => Promise<void>
  /** One of several workers of the same program: it only runs jobs, and leaves the rest to the first one. */
  jobsOnly?: boolean
  /** Asked before anything is taken up. False while an older copy of the database is being put right. */
  mayWork?: () => Promise<boolean>
  /** Called when one part fails; the worker goes on with the rest. */
  onError?: (part: string, error: unknown) => void
}

const SWEEP_EVERY_MS = 30_000
/** Jobs whose approved actions are carried out at the same time. One slow upload must not hold up a colleague's mail. */
const JOBS_IN_HAND = 6
const LATER_MOST_MS = 5 * 60_000
interface Approved { id: string; organizationId: string; requestKey: string; createdAt: Date }
/** In the order they were asked for. Two of one turn may have the same time, and `t10c0` comes after `t2c0`. */
const asAsked = (a: Approved, b: Approved): number => a.createdAt.getTime() - b.createdAt.getTime() || a.requestKey.length - b.requestKey.length || (a.requestKey < b.requestKey ? -1 : 1)

export class Worker {
  private lastSweep = 0
  private lastTidy = 0
  private lastCare = 0
  private stopping = false

  constructor(private readonly cfg: WorkerConfig, private readonly now: () => number = Date.now) {}

  /** By job, because what the person agreed to happens in the order it was asked. */
  private readonly inHand = new Map<string, Promise<void>>()
  /** Jobs whose approved actions could not be carried out just now, because something of ours is down: how often, and until when they wait. */
  private readonly later = new Map<string, { times: number; until: number }>()

  /** One round of everything, one after the other. The program itself uses keepGoing. */
  async tick(): Promise<boolean> {
    await this.chores()
    await this.care()
    const approved = await this.answers()
    await Promise.all(this.inHand.values())
    return (await this.jobs()) || approved
  }

  private may = async (): Promise<boolean> => !this.cfg.mayWork || (await this.guard('may it work', this.cfg.mayWork)) === true

  private jobs = async (): Promise<boolean> => (await this.may()) && (await this.guard('run', () => this.cfg.runner.runOne())) !== null

  private chores = async (): Promise<boolean> => {
    if (this.now() - this.lastSweep < SWEEP_EVERY_MS || !(await this.may())) return false
    this.lastSweep = this.now()
    await this.sweep()
    return false
  }

  /** It asks a model, and one that is away answers after minutes: bells, start times and new tools must not wait for that. */
  private care = async (): Promise<boolean> => {
    if (!this.cfg.memory || this.now() - this.lastCare < SWEEP_EVERY_MS || !(await this.may())) return false
    this.lastCare = this.now()
    await this.guard('memory', this.cfg.memory)
    return false
  }

  /** Starts what people said yes to. Each action runs once, whoever else is trying: the gate decides. */
  private answers = async (): Promise<boolean> => {
    if (this.inHand.size >= JOBS_IN_HAND || !(await this.may())) return false
    const wait = [...this.later].filter(([, l]) => l.until > this.now()).map(([jobId]) => jobId)
    const rows = await this.guard('find approved', () =>
      this.cfg.db.tx((q) => q<Approved & { jobId: string }>(
        `SELECT "id","organizationId","jobId","requestKey","createdAt" FROM "CoworkerAction" WHERE "status" = 'approved' AND NOT "jobId" = ANY($1::text[]) ORDER BY "approvedAt", "createdAt", "id" LIMIT 100`, [...this.inHand.keys(), ...wait])),
    )
    const byJob = new Map<string, Approved[]>()
    for (const a of rows ?? []) byJob.set(a.jobId, [...(byJob.get(a.jobId) ?? []), a])
    for (const [jobId, actions] of [...byJob].slice(0, JOBS_IN_HAND - this.inHand.size)) this.inHand.set(jobId, this.carryOut(jobId, [...actions].sort(asAsked)).finally(() => this.inHand.delete(jobId)))
    return byJob.size > 0
  }

  private async carryOut(jobId: string, actions: readonly Approved[]): Promise<void> {
    for (const a of actions) {
      if (!(await this.guard('carry out', () => this.cfg.gate.executeApproved(a.organizationId, a.id)))) {
        const times = (this.later.get(jobId)?.times ?? 0) + 1
        this.later.set(jobId, { times, until: this.now() + Math.min(LATER_MOST_MS, 1000 * 2 ** times) })
        return
      }
      this.later.delete(jobId)
      await this.guard('wake', () => this.cfg.runner.wakeAfterAnswer(a.organizationId, a.id))
    }
  }

  private async sweep(): Promise<void> {
    await this.guard('start due', async () => this.cfg.schedules?.startDue())
    await this.guard('standing work', async () => this.cfg.standing?.())
    await this.guard('watch', async () => this.cfg.watcher?.kick())
    if (this.now() - this.lastTidy >= 3_600_000) {
      this.lastTidy = this.now()
      await this.guard('tidy', async () => this.cfg.tidy?.())
    }
    await this.guard('look again', () => this.cfg.gate.lookAgain())
    const orgs = await this.guard('find firms', () =>
      this.cfg.db.tx((q) => q<{ o: string }>(`SELECT DISTINCT "organizationId" AS o FROM "CoworkerJob" WHERE "status" IN ('queued','working','waiting')
         UNION SELECT "organizationId" FROM "CoworkerAction" WHERE "status" IN ('waiting','approved','running')
         UNION SELECT "organizationId" FROM "CoworkerModelCall" WHERE "status" = 'running'`)),
    )
    for (const { o } of orgs ?? []) {
      await this.guard('sweep gate', () => this.cfg.gate.sweep(o))
      await this.guard('sweep door', () => this.cfg.door.sweep(o))
      await this.guard('wake lost', () => this.cfg.runner.wakeLost(o))
    }
  }

  private async guard<T>(part: string, fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn()
    } catch (error) {
      this.cfg.onError?.(part, error)
      return null
    }
  }

  /** Steps in hand finish; jobs go back into the line. */
  stop(): void {
    this.stopping = true
    this.cfg.runner.leave()
  }

  /** Jobs, answers and chores each go at their own pace: a long job must not keep an approved mail waiting. */
  async keepGoing(idleMs = 1000): Promise<void> {
    const loop = async (part: () => Promise<boolean>): Promise<void> => {
      while (!this.stopping) if (!(await part())) await new Promise((r) => setTimeout(r, idleMs))
    }
    await Promise.all((this.cfg.jobsOnly ? [this.jobs] : [this.jobs, this.answers, this.chores, this.care]).map(loop))
    await Promise.all(this.inHand.values())
  }
}
