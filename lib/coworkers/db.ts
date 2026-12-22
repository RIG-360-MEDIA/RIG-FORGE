/** The small database surface the coworkers code uses: parameterised SQL inside one transaction. */
import type { PrismaClient } from '@prisma/client'

export type Query = <T = Record<string, unknown>>(sql: string, ...params: unknown[]) => Promise<T[]>

export interface CoworkerDb {
  /** Runs `fn` in one transaction: all of it happens, or none. */
  tx<T>(fn: (q: Query) => Promise<T>): Promise<T>
}

const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 }

export function prismaCoworkerDb(prisma: Pick<PrismaClient, '$transaction'>): CoworkerDb {
  return {
    tx: (fn) =>
      prisma.$transaction(
        (t) => fn(<T>(sql: string, ...params: unknown[]) => t.$queryRawUnsafe<T[]>(sql, ...params)),
        TX_OPTIONS,
      ),
  }
}
