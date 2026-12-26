/** The small database surface the coworkers code uses: parameterised SQL inside one transaction. */
import type { PrismaClient } from '@prisma/client'

export type Query = <T = Record<string, unknown>>(sql: string, ...params: unknown[]) => Promise<T[]>

export interface CoworkerDb {
  /** Runs `fn` in one transaction: all of it happens, or none. `fn` may be run again, so it changes nothing outside. */
  tx<T>(fn: (q: Query) => Promise<T>): Promise<T>
  /** One question that changes nothing, without a transaction around it: one trip to the database instead of three. */
  ask?: Query
}

/**
 * For one statement that stands alone, and for reading that needs no lock: one trip instead of three. The database may be far away, and a step
 * asks it many times. A single statement happens as a whole or not at all by itself. If it clashes, it is done again the long way.
 */
export function quick(db: CoworkerDb): Query {
  const slow: Query = (sql, ...params) => db.tx((q) => q(sql, ...params))
  const { ask } = db
  if (!ask) return slow
  return async <T>(sql: string, ...params: unknown[]): Promise<T[]> => {
    try {
      return await ask<T>(sql, ...params)
    } catch (e) {
      if (!isClash(e)) throw e
      return slow<T>(sql, ...params)
    }
  }
}

interface Waiting { sql: string; params: unknown[]; done: (rows: unknown[]) => void; fail: (e: unknown) => void }
/**
 * Questions asked at the same moment (in one Promise.all) go to the database as one. Only for reading, and only for rows of text, whole numbers,
 * yes or no, and json: a date would come back as text.
 */
export function together(q: Query): Query {
  let waiting: Waiting[] = []
  const send = async (): Promise<void> => {
    const all = waiting
    waiting = []
    try {
      if (all.length === 1) { all[0]!.done(await q(all[0]!.sql, ...all[0]!.params)); return }
      const params: unknown[] = []
      const parts = all.map((a, i) => {
        const from = params.length
        params.push(...a.params)
        const sql = a.sql.replace(/\$(\d+)/g, (_m, n: string) => '$' + String(from + Number(n)))
        return `(SELECT COALESCE(json_agg(x), '[]'::json) FROM (${sql}) x) AS "r${i}"`
      })
      const [row] = await q<Record<string, unknown[]>>(`SELECT ${parts.join(', ')}`, ...params)
      all.forEach((a, i) => a.done(row![`r${i}`]!))
    } catch (e) {
      for (const a of all) a.fail(e)
    }
  }
  return <T>(sql: string, ...params: unknown[]) => new Promise<T[]>((done, fail) => {
    waiting.push({ sql, params, done: done as (rows: unknown[]) => void, fail })
    if (waiting.length === 1) setImmediate(() => void send())
  })
}

const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 }
/** Two waited for each other, or read what the other was changing: the database threw one out. Nothing of it was kept, so it is simply done again. */
const CLASH = ['40P01', '40001']
const MOST_AGAIN = 3
export function isClash(e: unknown): boolean {
  const { code, meta } = (e ?? {}) as { code?: string; meta?: { code?: string } }
  return code === 'P2034' || (code === 'P2010' && CLASH.includes(String(meta?.code)))
}

/** `onClash` hears of each one: it should be rare, and many of them mean that somebody locks in another order. */
export function prismaCoworkerDb(prisma: Pick<PrismaClient, '$transaction'> & Partial<Pick<PrismaClient, '$queryRawUnsafe'>>, o: { onClash?: (e: unknown) => void } = {}): CoworkerDb {
  return {
    ...(prisma.$queryRawUnsafe ? { ask: <T>(sql: string, ...params: unknown[]) => prisma.$queryRawUnsafe!<T[]>(sql, ...params) } : {}),
    tx: async (fn) => {
      for (let again = 0; ; again++) {
        try {
          return await prisma.$transaction((t) => fn(<T>(sql: string, ...params: unknown[]) => t.$queryRawUnsafe<T[]>(sql, ...params)), TX_OPTIONS)
        } catch (e) {
          if (!isClash(e)) throw e
          o.onClash?.(e)
          if (again >= MOST_AGAIN) throw e
          await new Promise((r) => setTimeout(r, 20 * 2 ** again + Math.random() * 30))
        }
      }
    },
  }
}
