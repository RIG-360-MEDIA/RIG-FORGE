/**
 * The worker's own house-keeping, apart from the jobs: the sign of life, the book of deletions, putting right after a restore,
 * the clean-up, and people and firms that leave. Nothing else of the worker runs before `start` has ended.
 */
import { randomUUID } from 'node:crypto'

import { Bookkeeper, type Book } from './book'
import type { CoworkerDb } from './db'
import { Errands } from './errands'
import { Faults } from './faults'
import { FirmPacker } from './firm-files'
import { FirmDeleter } from './firm-gone'
import { Keeper } from './keep-run'
import { PersonWipe, type WipeConfig } from './person-wipe'
import { Restorer, type Restored, type RestoreConfig } from './restore'

const BEAT_MS = 30_000
const CLEAN_MS = 3_600_000
const MONTH_MS = 30 * 86_400_000

export interface HouseConfig {
  db: CoworkerDb
  /** Without it (only in tests) nobody notices a restore. */
  book?: Book
  version: string
  now?: () => number
  canLook: RestoreConfig['canLook']
  forget?: WipeConfig['forget'] & RestoreConfig['forget']
  onError: (part: string, error: unknown) => void
  /** An older copy was put back and everything is right again. Numbers only. */
  onRestored?: (r: Restored) => void
  /** More that is looked at every half minute, such as alerts. */
  watch?: () => Promise<void>
}

export class House {
  readonly id = randomUUID()
  readonly faults: Faults
  private readonly keeper: Bookkeeper | null
  private readonly restorer: Restorer | null
  private readonly now: () => number
  private readonly errands: Errands[]
  private readonly doneAt = new Map<string, number>()
  private asked: { at: number; may: Promise<boolean> } | null = null

  constructor(private readonly cfg: HouseConfig) {
    const { db, book, now, canLook, forget } = cfg
    this.now = now ?? Date.now
    this.faults = new Faults(db, this.now)
    this.keeper = book ? new Bookkeeper({ db, book, now }) : null
    this.restorer = book ? new Restorer({ db, book, now, canLook, forget }) : null
    const [clean, wipe, packer, deleter] = [new Keeper({ db, now }), new PersonWipe({ db, now, forget }), new FirmPacker({ db, now }), new FirmDeleter({ db, now })]
    this.errands = [
      // Not held up by mayWork: it is what finds out and puts right.
      new Errands([{ name: 'sign of life', go: this.every('beat', BEAT_MS, () => this.beat()) }], cfg.onError),
      new Errands([{ name: 'clean up', go: this.every('clean', CLEAN_MS, () => clean.allFirms((e) => cfg.onError('clean up', e))) }], cfg.onError, this.mayWork),
      new Errands([{ name: 'a person leaves', go: () => wipe.runOne() }, { name: 'pack a firm', go: () => packer.runOne() }, { name: 'a firm leaves', go: () => deleter.runOne() }], cfg.onError, this.mayWork),
      ...(cfg.watch ? [new Errands([{ name: 'look what is wrong', go: this.every('watch', BEAT_MS, cfg.watch) }], cfg.onError, this.mayWork)] : []),
    ]
  }

  /** Before anything else. `restored`: the owner says that a copy was put back. */
  async start(restored = false): Promise<void> {
    const at = new Date(this.now()).toISOString()
    if (await this.keeper?.look(restored)) await this.putRight()
    await this.cfg.db.tx((q) => q(`INSERT INTO "CoworkerWorker" ("id","version","startedAt","seenAt") VALUES ($1,$2,$3::timestamptz,$3::timestamptz)`, this.id, this.cfg.version.slice(0, 60), at))
    await this.beat()
    this.doneAt.set('beat', this.now())
  }

  /** Asked very often, so one answer counts for a second. */
  mayWork = (): Promise<boolean> => {
    if (!this.keeper) return Promise.resolve(true)
    if (!this.asked || this.now() - this.asked.at >= 1000) this.asked = { at: this.now(), may: this.keeper.mayWork() }
    return this.asked.may
  }

  /** Every half minute: I am alive, what went wrong, and what was deleted. */
  async beat(): Promise<void> {
    if (this.keeper && !(await this.keeper.beat())) await this.putRight()
    await this.cfg.db.tx(async (q) => {
      const at = new Date(this.now()).toISOString()
      // After a restore this worker is not in the list yet.
      await q(`INSERT INTO "CoworkerWorker" ("id","version","startedAt","seenAt") VALUES ($1,$2,$3::timestamptz,$3::timestamptz) ON CONFLICT ("id") DO UPDATE SET "seenAt" = EXCLUDED."seenAt"`, this.id, this.cfg.version.slice(0, 60), at)
      const old = new Date(this.now() - MONTH_MS).toISOString()
      await q(`DELETE FROM "CoworkerWorker" WHERE "seenAt" < $1::timestamptz`, old)
      await q(`DELETE FROM "CoworkerFault" WHERE "hour" < $1::timestamptz`, old)
    })
    await this.faults.write()
  }

  private async putRight(): Promise<void> {
    // A new book begins here. Without a number it would look lost again at the next start.
    if ((await this.cfg.book!.beat()) === null) await this.cfg.book!.setBeat(0)
    const r = await this.restorer!.putRight()
    this.asked = null
    // From here on the higher number counts.
    if (await this.keeper!.look()) throw new Error('a restore is still not right')
    if (r) this.cfg.onRestored?.(r)
  }

  private every(name: string, ms: number, fn: () => Promise<void>): () => Promise<boolean> {
    return async () => {
      if (this.now() - (this.doneAt.get(name) ?? 0) < ms) return false
      this.doneAt.set(name, this.now())
      await fn()
      return false
    }
  }

  keepGoing(): Promise<unknown> { return Promise.all(this.errands.map((e) => e.keepGoing())) }
  stop(): void { for (const e of this.errands) e.stop() }
  /** Stopped on purpose is not the same as gone silent. */
  async ended(): Promise<void> { await this.cfg.db.tx((q) => q(`UPDATE "CoworkerWorker" SET "stoppedAt" = $2::timestamptz, "seenAt" = $2::timestamptz WHERE "id" = $1`, this.id, new Date(this.now()).toISOString())) }
}
