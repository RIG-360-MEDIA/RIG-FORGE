/**
 * Read-only database access for the nightly replays (plan OWN-07; ST7.02.08
 * TEST "the job holds no write grant (connection role check)").
 *
 * Connects with FORGE_RO_DATABASE_URL (never DATABASE_URL), then refuses to
 * run if the role can INSERT, UPDATE, DELETE or TRUNCATE any table in the
 * schema: a replay job must not be able to change what it measures.
 * The URL is never printed.
 */
import { PrismaClient } from '@prisma/client'

export const WRITE_GRANT_SQL = `
  SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
   WHERE s.nspname = current_schema() AND c.relkind IN ('r', 'p')
     AND (has_table_privilege(c.oid, 'INSERT') OR has_table_privilege(c.oid, 'UPDATE')
          OR has_table_privilege(c.oid, 'DELETE') OR has_table_privilege(c.oid, 'TRUNCATE'))`

/** Pure decision on the privilege count (tested). */
export function assertNoWriteGrant(writableTables: number): void {
  if (!Number.isInteger(writableTables)) throw new Error('read-only check failed: privilege count unreadable')
  if (writableTables > 0) throw new Error(`refused: the replay role can write to ${writableTables} table(s); use the read-only role (OWN-07)`)
}

export async function openReadOnly(env: NodeJS.ProcessEnv = process.env): Promise<PrismaClient> {
  const url = env.FORGE_RO_DATABASE_URL
  if (!url) throw new Error('FORGE_RO_DATABASE_URL is not set (read-only role, OWN-07)')
  const db = new PrismaClient({ datasources: { db: { url } } })
  const rows = await db.$queryRawUnsafe<Array<{ n: number }>>(WRITE_GRANT_SQL)
  try {
    assertNoWriteGrant(Number(rows[0]?.n))
  } catch (e) {
    await db.$disconnect()
    throw e
  }
  return db
}
