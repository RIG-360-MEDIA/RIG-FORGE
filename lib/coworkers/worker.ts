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
  /** Looks at tools an admin just added. */
  lookAtNew?: () => Promise<void>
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

export class Worker {
  private lastSweep = 0
  private lastTidy = 0
  private stopping = false

  constructor(private readonly cfg: WorkerConfig, private readonly now: () => number = Date.now) {}

  /** By job, because what the person agreed to together happens in the order it was asked. */
  private readonly inHand = new Map<string, Promise<void>>()

  /** One round of everything, one after the other. The program itself uses keepGoing. */
  async tick(): Promise<boolean> {
    await this.chores()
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

  /** Starts what people said yes to. Each action runs once, whoever else is trying: the gate decides. */
  private answers = async (): Promise<boolean> => {
    if (this.inHand.size >= JOBS_IN_HAND || !(await this.may())) return false
    const rows = await this.guard('find approved', () =>
      this.cfg.db.tx((q) => q<{ id: string; organizationId: string; jobId: string }>(
        `SELECT "id","organizationId","jobId" FROM "CoworkerAction" WHERE "status" = 'approved' AND NOT "jobId" = ANY($1::text[]) ORDER BY "approvedAt", "createdAt", "id" LIMIT 100`, [...this.inHand.keys()])),
    )
    const byJob = new Map<string, Array<{ id: string; organizationId: string }>>()
    for (const a of rows ?? []) byJob.set(a.jobId, [...(byJob.get(a.jobId) ?? []), a])
    for (const [jobId, actions] of [...byJob].slice(0, JOBS_IN_HAND - this.inHand.size)) this.inHand.set(jobId, this.carryOut(actions).finally(() => this.inHand.delete(jobId)))
    return byJob.size > 0
  }

  private async carryOut(actions: ReadonlyArray<{ id: string; organizationId: string }>): Promise<void> {
    for (const a of actions) {
      await this.guard('carry out', () => this.cfg.gate.executeApproved(a.organizationId, a.id))
      await this.guard('wake', () => this.cfg.runner.wakeAfterAnswer(a.organizationId, a.id))
    }
  }

  private async sweep(): Promise<void> {
    await this.guard('start due', async () => this.cfg.schedules?.startDue())
    await this.guard('look at new tools', async () => this.cfg.lookAtNew?.())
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

  stop(): void {
    this.stopping = true
  }

  /** Jobs, answers and chores each go at their own pace: a long job must not keep an approved mail waiting. */
  async keepGoing(idleMs = 1000): Promise<void> {
    const loop = async (part: () => Promise<boolean>): Promise<void> => {
      while (!this.stopping) if (!(await part())) await new Promise((r) => setTimeout(r, idleMs))
    }
    await Promise.all((this.cfg.jobsOnly ? [this.jobs] : [this.jobs, this.answers, this.chores]).map(loop))
    await Promise.all(this.inHand.values())
  }
}
