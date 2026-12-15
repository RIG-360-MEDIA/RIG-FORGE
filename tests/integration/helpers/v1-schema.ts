// RT-B-01/02: a copy of a table as it is on production BEFORE a PR's SQL is
// applied (the new columns dropped), in its own schema, with a Prisma client
// bound to that schema. Proves the code runs against the old database.
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

export async function v1Schema(baseUrl: string, tables: Record<string, string[]>): Promise<{ db: PrismaClient; drop(): Promise<void> }> {
  const admin = new PrismaClient({ datasourceUrl: baseUrl })
  const schema = `it_v1_${randomUUID().slice(0, 8)}`
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`)
  for (const [table, dropCols] of Object.entries(tables)) {
    await admin.$executeRawUnsafe(`CREATE TABLE "${schema}"."${table}" (LIKE public."${table}" INCLUDING DEFAULTS)`)
    for (const c of dropCols) await admin.$executeRawUnsafe(`ALTER TABLE "${schema}"."${table}" DROP COLUMN IF EXISTS "${c}"`)
  }
  const u = new URL(baseUrl)
  u.searchParams.set('schema', schema)
  const db = new PrismaClient({ datasourceUrl: u.toString() })
  return {
    db,
    async drop() {
      await db.$disconnect()
      await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`)
      await admin.$disconnect()
    },
  }
}
