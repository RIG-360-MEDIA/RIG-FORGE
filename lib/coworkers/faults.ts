/**
 * What goes wrong in the worker, counted by the hour. Only the name of the part and the kind of fault are kept: a message can
 * hold the words of a job, and a name of a job or of an added tool says which firm it was.
 */
import type { CoworkerDb } from './db'

const LONGEST = 40
/** Our own names of parts pass; a number, a job or an added tool in them does not. */
export function partOf(part: string): string {
  const [first = '', second = ''] = part.split(' ')
  if (first === 'job') return 'job'
  if (first === 'model' && second !== '') return 'model size'
  if (first === 'tool') return /^[a-z]{2,20}(\.[a-z-]{2,30})?$/.test(second) ? `tool ${second.split('.')[0]}` : 'added tool'
  return /^[a-z' -]+$/.test(part) ? part.slice(0, LONGEST) : 'other'
}
export function kindOf(error: unknown): string {
  const e = error as { name?: unknown; code?: unknown } | null
  const name = typeof e?.name === 'string' && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'unknown'
  return typeof e?.code === 'string' && /^[A-Z][A-Z0-9_]{1,24}$/.test(e.code) ? `${name} ${e.code}` : name
}

export class Faults {
  private counts = new Map<string, { part: string; kind: string; n: number; at: number }>()
  constructor(private readonly db: CoworkerDb, private readonly now: () => number = Date.now) {}

  note(part: string, error: unknown): void {
    const [p, k] = [partOf(part), kindOf(error)]
    const had = this.counts.get(`${p}\n${k}`)
    this.counts.set(`${p}\n${k}`, { part: p, kind: k, n: (had?.n ?? 0) + 1, at: this.now() })
  }

  /** Written together, every half minute. What could not be written is kept for the next time. */
  async write(): Promise<void> {
    const mine = this.counts
    this.counts = new Map()
    try {
      if (mine.size === 0) return
      await this.db.tx(async (q) => {
        for (const c of mine.values()) await q(
          `INSERT INTO "CoworkerFault" ("hour","part","kind","n","lastAt") VALUES (date_trunc('hour', $4::timestamptz), $1, $2, $3::int, $4::timestamptz)
           ON CONFLICT ("hour","part","kind") DO UPDATE SET "n" = "CoworkerFault"."n" + EXCLUDED."n", "lastAt" = GREATEST("CoworkerFault"."lastAt", EXCLUDED."lastAt")`, c.part, c.kind, c.n, new Date(c.at).toISOString())
      })
    } catch (e) {
      for (const [k, c] of mine) this.counts.set(k, { ...c, n: c.n + (this.counts.get(k)?.n ?? 0) })
      throw e
    }
  }
}
