/**
 * Expand-then-deploy guard (red team RT-B-01/02, docs/quality/MERGE-ORDER.md).
 *
 * SQL in prisma/manual reaches production only when the owner applies it
 * (OWN-08), while Render deploys main at once. Code that needs a new column or
 * table therefore asks here first and keeps its current behaviour when the
 * column is not there yet. One information_schema query per table per
 * process; a "missing" answer is checked again after SCHEMA_RECHECK_MS so an
 * applied SQL file takes effect without a restart. Columns are only ever
 * added (expand), so a "present" answer is cached for good.
 */
import { prisma } from '@/lib/db'

export const SCHEMA_RECHECK_MS = 60_000

export interface SchemaProbeClient {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>
}

interface Entry { columns: Set<string>; at: number }
let cache = new WeakMap<object, Map<string, Entry>>()

const COLUMNS_SQL = 'SELECT column_name::text AS column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1'

async function load(db: SchemaProbeClient, table: string, now: number): Promise<Entry | null> {
  try {
    const rows = await db.$queryRawUnsafe<Array<{ column_name: string }>>(COLUMNS_SQL, table)
    return { columns: new Set(rows.map((r) => r.column_name)), at: now }
  } catch (err) {
    // Database unreachable: answer "not there" (the fallback path) and do not cache.
    console.error('[schema-features] information_schema check failed', table, err instanceof Error ? err.message.slice(0, 160) : err)
    return null
  }
}

async function check(table: string, ok: (cols: Set<string>) => boolean, db: SchemaProbeClient, clock: () => number): Promise<boolean> {
  let perDb = cache.get(db)
  if (!perDb) { perDb = new Map(); cache.set(db, perDb) }
  const now = clock()
  const entry = perDb.get(table)
  if (entry && (ok(entry.columns) || now - entry.at <= SCHEMA_RECHECK_MS)) return ok(entry.columns)
  const fresh = await load(db, table, now)
  if (!fresh) return false
  perDb.set(table, fresh)
  return ok(fresh.columns)
}

const defaultDb = (): SchemaProbeClient => prisma as unknown as SchemaProbeClient

/** True when the table has every one of the columns. */
export function hasColumns(table: string, columns: readonly string[], db: SchemaProbeClient = defaultDb(), clock: () => number = Date.now): Promise<boolean> {
  return check(table, (cols) => cols.size > 0 && columns.every((c) => cols.has(c)), db, clock)
}

/** True when the table exists. */
export function hasTable(table: string, db: SchemaProbeClient = defaultDb(), clock: () => number = Date.now): Promise<boolean> {
  return check(table, (cols) => cols.size > 0, db, clock)
}

/** Test hook. */
export function resetSchemaFeatures(): void {
  cache = new WeakMap()
}
