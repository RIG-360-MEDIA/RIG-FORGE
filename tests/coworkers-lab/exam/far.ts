// With the owner's own model the database stands on another computer, behind a slow line. A coworker is not to blame for that
// wait, so it is measured and does not count against the time a job may take. On one machine with the database it is next to nothing.
import type { Query } from '../../../lib/coworkers/db'

/** What a job asked the database: in how many trips, and which questions most often. `again`: the same question with the same details, since the model last spoke. */
export interface Asked { ms: number; trips: number; most: Array<{ sql: string; n: number; again: number }> }
const MOST = 40

export class FarLine {
  private trips = 0
  private readonly asked = new Map<string, { n: number; again: number }>()
  private readonly said = new Set<string>()
  private open = 0
  private asking = 0
  private since = 0
  private sum = 0
  constructor(private readonly now: () => number = Date.now) {}

  /** Time in which only the database was waited for. While the model thinks, the job goes on. */
  get ms(): number { return this.sum + (this.waiting ? this.now() - this.since : 0) }
  private get waiting(): boolean { return this.open > 0 && this.asking === 0 }
  private change(what: 'open' | 'asking', by: 1 | -1): void {
    const was = this.waiting
    if (was) this.sum += this.now() - this.since
    this[what] += by
    if (this.waiting) this.since = this.now()
  }
  private async during<T>(what: 'open' | 'asking', run: () => Promise<T>): Promise<T> {
    this.change(what, 1)
    try { return await run() } finally { this.change(what, -1) }
  }
  database<T>(run: () => Promise<T>): Promise<T> { return this.during('open', run) }
  model<T>(run: () => Promise<T>): Promise<T> { this.said.clear(); return this.during('asking', run) }
  /** One transaction of the program. Its beginning and its end are trips as well. */
  count(q: Query): Query {
    this.trips += 2
    return ((sql: string, ...args: unknown[]) => { this.note(sql, args); return q(sql, ...args) }) as Query
  }
  /** One question that stands alone. */
  alone<T>(q: Query, sql: string, args: readonly unknown[]): Promise<T[]> { this.note(sql, args); return this.during('open', () => q<T>(sql, ...args)) }
  private note(sql: string, args: readonly unknown[]): void {
    this.trips++
    const words = sql.replace(/\s+/g, ' ').trim()
    const same = `${words}\n${JSON.stringify(args, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v))}`
    const x = this.asked.get(words) ?? { n: 0, again: 0 }
    this.asked.set(words, { n: x.n + 1, again: x.again + (this.said.has(same) ? 1 : 0) })
    this.said.add(same)
  }
  get all(): Asked { return { ms: Math.round(this.ms), trips: this.trips, most: [...this.asked].map(([sql, x]) => ({ sql: sql.slice(0, 220), ...x })).sort((a, b) => b.n - a.n).slice(0, MOST) } }
}
