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
 *
 * Why a raw INSERT on the old schema: Prisma sends every @default of the model
 * (and RETURNs every column), so a model with a column the database does not
 * have yet cannot be created through Prisma at all (proved in
 * tests/integration/query-log-v1-pg.test.ts).
 *
 * This file is identical in every PR that ships it (#42, #36): keep it so.
 */
export const SCHEMA_RECHECK_MS = 60_000

export interface SchemaProbeClient {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>
}
export interface SchemaWriteClient {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>
}

interface Entry { columns: Set<string>; at: number }
let cache = new WeakMap<object, Map<string, Entry>>()

const COLUMNS_SQL = 'SELECT column_name::text AS column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1'

async function appClient(): Promise<SchemaProbeClient> {
  // Loaded lazily: lib/db may itself use this module.
  return (await import('@/lib/db')).prisma as unknown as SchemaProbeClient
}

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

async function check(table: string, ok: (cols: Set<string>) => boolean, dbArg: SchemaProbeClient | undefined, clock: () => number): Promise<boolean> {
  const db = dbArg ?? (await appClient())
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

/** True when the table has every one of the columns. */
export function hasColumns(table: string, columns: readonly string[], db?: SchemaProbeClient, clock: () => number = Date.now): Promise<boolean> {
  return check(table, (cols) => cols.size > 0 && columns.every((c) => cols.has(c)), db, clock)
}

/** True when the table exists. */
export function hasTable(table: string, db?: SchemaProbeClient, clock: () => number = Date.now): Promise<boolean> {
  return check(table, (cols) => cols.size > 0, db, clock)
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * INSERT of exactly these columns (undefined ones left out), parameterised.
 * The write path while a PR's new columns are not applied. Table and column
 * names come from code, never from input; anything else is refused.
 * casts: a Postgres type per column ("jsonb" values are JSON-encoded).
 */
export async function insertColumns(db: SchemaWriteClient, table: string, row: Record<string, unknown>, casts: Record<string, string> = {}): Promise<void> {
  const cols = Object.keys(row).filter((c) => row[c] !== undefined)
  for (const name of [table, ...cols, ...Object.values(casts).map((t) => t.replace(/\[\]$/, ''))]) {
    if (!IDENT.test(name)) throw new Error(`insertColumns: bad identifier ${JSON.stringify(name)}`)
  }
  const values = cols.map((c) => (casts[c] === 'jsonb' && row[c] !== null ? JSON.stringify(row[c]) : row[c]))
  const params = cols.map((c, i) => `$${i + 1}${casts[c] ? `::${casts[c]}` : ''}`)
  await db.$executeRawUnsafe(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${params.join(', ')})`, ...values)
}

/** Test hook. */
export function resetSchemaFeatures(): void {
  cache = new WeakMap()
}
