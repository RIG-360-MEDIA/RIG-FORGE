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
  /** Looks at watched pages, folders and mail. It does not keep the worker waiting. */
  watcher?: { kick(): void }
  /** Looks at tools an admin just added. */
  lookAtNew?: () => Promise<void>
  /** Small tidying, once an hour. */
  tidy?: () => Promise<void>
  /** Called when one part fails; the worker goes on with the rest. */
  onError?: (part: string, error: unknown) => void
}

const SWEEP_EVERY_MS = 30_000

export class Worker {
  private lastSweep = 0
  private lastTidy = 0
  private stopping = false

  constructor(private readonly cfg: WorkerConfig, private readonly now: () => number = Date.now) {}

  /** One round. Returns true when it found something to do. */
  async tick(): Promise<boolean> {
    if (this.now() - this.lastSweep >= SWEEP_EVERY_MS) {
      this.lastSweep = this.now()
      await this.sweep()
    }
    const approved = await this.carryOut()
    const ran = await this.guard('run', () => this.cfg.runner.runOne())
    return approved > 0 || ran !== null
  }

  /** Approved actions. Each runs once, whoever else is trying: the gate decides. */
  private async carryOut(): Promise<number> {
    const rows = await this.guard('find approved', () =>
      this.cfg.db.tx((q) => q<{ id: string; organizationId: string }>(`SELECT "id","organizationId" FROM "CoworkerAction" WHERE "status" = 'approved' ORDER BY "approvedAt", "id" LIMIT 20`)),
    )
    for (const a of rows ?? []) {
      await this.guard('carry out', () => this.cfg.gate.executeApproved(a.organizationId, a.id))
      await this.guard('wake', () => this.cfg.runner.wakeAfterAnswer(a.organizationId, a.id))
    }
    return rows?.length ?? 0
  }

  private async sweep(): Promise<void> {
    await this.guard('start due', async () => this.cfg.schedules?.startDue())
    await this.guard('watch', async () => this.cfg.watcher?.kick())
    await this.guard('look at new tools', async () => this.cfg.lookAtNew?.())
    if (this.now() - this.lastTidy >= 3_600_000) {
      this.lastTidy = this.now()
      await this.guard('tidy', async () => this.cfg.tidy?.())
    }
    await this.guard('look again', () => this.cfg.gate.lookAgain())
    const orgs = await this.guard('find firms', () =>
      this.cfg.db.tx((q) => q<{ o: string }>(`SELECT DISTINCT "organizationId" AS o FROM "CoworkerJob" WHERE "status" IN ('queued','working','waiting')
         UNION SELECT "organizationId" FROM "CoworkerAction" WHERE "undoes" IS NOT NULL AND "status" IN ('waiting','approved','running')`)),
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

  async keepGoing(idleMs = 1000): Promise<void> {
    while (!this.stopping) if (!(await this.tick())) await new Promise((r) => setTimeout(r, idleMs))
  }
}
