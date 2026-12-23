/** Where the tables of a job are kept. Only fixed actions reach them; nobody writes a query of their own. */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { rootJob, type JobPlace } from './files'
import type { Table, Value } from './table-parts'

export const MOST_TABLES = 80
export interface StoredTable extends Table { id: string; file: string }
interface Row { no: number; name: string; file: string; columns: string[]; rows: Array<[number, ...Value[]]>; notes: string[] }

const toTable = (r: Row): StoredTable => ({ id: `table${r.no}`, name: r.name, file: r.file, columns: r.columns, rows: r.rows.map(([at, ...cells]) => ({ at, cells })), notes: r.notes })
const clean = (v: Value): Value => (typeof v === 'string' ? v.replaceAll('\u0000', '').slice(0, 4000) : v)
const COLUMNS = '"no","name","file","columns","rows","notes"'

/** All tables of one step, or none. A second run of the step gives back the first ones. */
export async function keepTables(db: CoworkerDb, at: JobPlace, tables: ReadonlyArray<Table & { file: string }>, now = new Date()): Promise<StoredTable[] | null> {
  return db.tx(async (q) => {
    const root = await rootJob(q, at.orgId, at.jobId)
    if (!root) return null
    await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, at.orgId, root)
    const had = await q<Row>(`SELECT ${COLUMNS} FROM "CoworkerTable" WHERE "organizationId" = $1 AND "actionId" = $2 ORDER BY "part"`, at.orgId, at.actionId)
    if (had.length > 0) return had.map(toTable)
    const [n] = await q<{ most: number | null; count: number }>(`SELECT max("no") AS most, count(*)::int AS count FROM "CoworkerTable" WHERE "organizationId" = $1 AND "jobId" = $2`, at.orgId, root)
    if (n!.count + tables.length > MOST_TABLES) return null
    const out: StoredTable[] = []
    for (const [part, t] of tables.entries()) {
      const row: Row = { no: (n!.most ?? 0) + part + 1, name: t.name.replaceAll('\u0000', '').slice(0, 200), file: t.file, columns: t.columns.map((c) => String(clean(c))), rows: t.rows.map((r) => [r.at, ...r.cells.map(clean)]), notes: t.notes }
      await q(
        `INSERT INTO "CoworkerTable" ("id","organizationId","jobId","no","actionId","part","name","file","columns","rows","notes","createdAt") VALUES ($1,$2,$3,$4::int,$5,$6::int,$7,$8,$9::jsonb,$10::jsonb,$11::text[],$12::timestamptz)`,
        randomUUID(), at.orgId, root, row.no, at.actionId, part, row.name, row.file, JSON.stringify(row.columns), JSON.stringify(row.rows), row.notes, now.toISOString(),
      )
      out.push(toTable(row))
    }
    return out
  })
}

/** Only a table of this same job, or of a helper in it. */
export async function openTable(q: Query, orgId: string, jobId: string, id: string): Promise<StoredTable | null> {
  const no = /^\s*table\s?(\d{1,4})\s*$/i.exec(id)?.[1]
  const root = no ? await rootJob(q, orgId, jobId) : null
  if (!root) return null
  const [r] = await q<Row>(`SELECT ${COLUMNS} FROM "CoworkerTable" WHERE "organizationId" = $1 AND "jobId" = $2 AND "no" = $3::int`, orgId, root, Number(no))
  return r ? toTable(r) : null
}
