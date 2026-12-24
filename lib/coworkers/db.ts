/** The small database surface the coworkers code uses: parameterised SQL inside one transaction. */
import type { PrismaClient } from '@prisma/client'

export type Query = <T = Record<string, unknown>>(sql: string, ...params: unknown[]) => Promise<T[]>

export interface CoworkerDb {
  /** Runs `fn` in one transaction: all of it happens, or none. `fn` may be run again, so it changes nothing outside. */
  tx<T>(fn: (q: Query) => Promise<T>): Promise<T>
  /** One question that changes nothing, without a transaction around it: one trip to the database instead of three. */
  ask?: Query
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
