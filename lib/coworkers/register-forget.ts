/**
 * Taking words out of a register for good. A row that is changed keeps its old values, so that a change can be taken back;
 * what somebody had forgotten may not live on there. And one row can be deleted with all that ever stood in it.
 */
import type { Query } from './db'
import { onHold } from './keep'
import type { Marks } from './memory-stored'
import { same, wipeAny, wipeText } from './memory-trace'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import type { Register } from './register-store'
import { shown, type Cell, type Column } from './register-values'

/** One row and its history. `r` is held by `findRegister(…, { change: true })` in the same step of the database, which also looked at the rights. */
export async function deleteRow(q: Query, who: Person, r: Register, a: { rowId: string; ver: number }, now: Date): Promise<'done' | 'not-found' | 'changed-meanwhile' | 'on-hold'> {
  const [row] = await q<{ ver: number; byUserId: string; changedByUserId: string }>(`SELECT "ver","byUserId","changedByUserId" FROM "CoworkerRegisterRow" WHERE "organizationId" = $1 AND "registerId" = $2 AND "id" = $3 AND "state" <> 'gone'`, r.organizationId, r.id, a.rowId)
  if (!row) return 'not-found'
  if (row.ver !== a.ver) return 'changed-meanwhile'
  const others = await q<{ byUserId: string }>(`SELECT DISTINCT "byUserId" FROM "CoworkerRegisterChange" WHERE "organizationId" = $1 AND "rowId" = $2`, r.organizationId, a.rowId)
  for (const userId of new Set([who.userId, r.userId, row.byUserId, row.changedByUserId, ...others.map((o) => o.byUserId)])) if (await onHold(q, r.organizationId, { userId })) return 'on-hold'
  await dropRows(q, r.organizationId, [a.rowId])
  await q(`UPDATE "CoworkerRegister" SET "changedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, r.organizationId, r.id, now.toISOString())
  // The record can never be changed, so it does not say what stood there.
  await appendRecord(q, { orgId: r.organizationId, event: 'register-row-deleted', jobId: null, actorId: who.userId, summary: r.scope === 'me' ? 'a row of their own register' : `a row, ${r.scope}: ${r.name}` }, now)
  return 'done'
}

async function dropRows(q: Query, orgId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await q(`DELETE FROM "CoworkerRegisterChange" WHERE "organizationId" = $1 AND "rowId" = ANY($2::text[])`, orgId, ids)
  await q(`DELETE FROM "CoworkerRegisterRow" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, orgId, ids)
}

// --- forgetting ---------------------------------------------------------------------------------------------------------

/**
 * The registers whose history may hold words of this person. The number of its last change stands in the name, so that what
 * is changed after something was forgotten is looked at too: the value that stood there until then goes into the history.
 * The person stands in it as well, because two people can have written into one register.
 */
export const REGISTERS_WITH_HISTORY = `SELECT $2::text || ':' || r."id" || ':' || (extract(epoch FROM r."changedAt") * 1000)::bigint AS "id" FROM "CoworkerRegister" r WHERE r."organizationId" = $1
  AND ((r."scope" = 'me' AND r."userId" = $2) OR (r."scope" <> 'me' AND EXISTS (SELECT 1 FROM "CoworkerRegisterChange" c WHERE c."organizationId" = $1 AND c."registerId" = r."id" AND c."byUserId" = $2)))`

const PAGE = 1000
/** Clocks of two programs differ a little. */
const MARGIN_MS = 10 * 60_000
interface Old { id: string; before: Cell[] | null; source: string | null; theirs: boolean; wrote: boolean }
interface Now { id: string; cells: Cell[]; state: string; source: string | null; changedSource: string | null; put: boolean; changed: boolean }

/** `seen`: names from REGISTERS_WITH_HISTORY that were not looked at yet. In a shared one only what this person wrote is touched. */
export async function wipeRegisters(q: Query, who: Person, m: Marks, seen: readonly string[]): Promise<void> {
  for (const name of [...seen].sort()) {
    const whole = name.slice(0, name.lastIndexOf(':') + 1)
    const id = whole.slice(who.userId.length + 1, -1)
    // Once it was looked at, only what came after that is new.
    const earlier = await q<{ rowId: string }>(`DELETE FROM "CoworkerEndedSeen" WHERE "organizationId" = $1 AND "userId" = $2 AND "what" = 'register' AND "rowId" <> $3 AND left("rowId", length($4)) = $4 RETURNING "rowId"`, who.orgId, who.userId, name, whole)
    const last = Math.max(0, ...earlier.map((e) => Number(e.rowId.slice(whole.length))))
    const [r] = await q<Register>(`SELECT * FROM "CoworkerRegister" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, who.orgId, id)
    if (r) await wipeOne(q, who, r, m, new Date(Math.max(0, last - MARGIN_MS)).toISOString())
  }
}

async function wipeOne(q: Query, who: Person, r: Register, m: Marks, since: string): Promise<void> {
  const text = (v: string | null): string | null => (v !== null && wipeText(v, m.read, m.sum) !== v ? null : v)
  const cells = (v: readonly Cell[]): Cell[] => v.map((x, k) => (holds(r.columns[k], x, m) ? null : x))
  const mine = r.scope === 'me'
  for (let from = ''; ; ) {
    // What a colleague changed in a row this person wrote before keeps their words as the value from before it.
    const page = await q<Old>(
      `SELECT c."id", c."before", c."source", c."byUserId" = $3 AS "theirs", c."before" IS NOT NULL AND EXISTS (SELECT 1 FROM "CoworkerRegisterChange" e WHERE e."organizationId" = $1 AND e."rowId" = c."rowId" AND e."ver" < c."ver" AND e."byUserId" = $3) AS "wrote"
       FROM "CoworkerRegisterChange" c WHERE c."organizationId" = $1 AND c."registerId" = $2 AND c."at" >= $4::timestamptz AND c."id" > $5 ORDER BY c."id" LIMIT ${PAGE}`, who.orgId, r.id, who.userId, since, from)
    for (const c of page) {
      const next = [c.before && (mine || c.wrote) ? cells(c.before) : c.before, mine || c.theirs ? text(c.source) : c.source] as const
      if (!same(next, [c.before, c.source])) await q(`UPDATE "CoworkerRegisterChange" SET "before" = NULLIF($3::jsonb, 'null'::jsonb), "source" = $4 WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, c.id, JSON.stringify(next[0]), next[1])
    }
    if (page.length < PAGE) break
    from = page.at(-1)!.id
  }
  const gone: string[] = []
  for (let from = ''; ; ) {
    const page = await q<Now>(
      `SELECT t."id", t."cells", t."state", t."source", t."changedSource", t."byUserId" = $3 AS "put", t."changedByUserId" = $3 AS "changed" FROM "CoworkerRegisterRow" t
       WHERE t."organizationId" = $1 AND t."registerId" = $2 AND t."changedAt" >= $4::timestamptz AND t."id" > $5 ORDER BY t."id" LIMIT ${PAGE}`, who.orgId, r.id, who.userId, since, from)
    for (const t of page) {
      // It was put in and that was taken back: nobody can see it, so nobody can decide about it.
      if (t.state === 'gone' && (mine || t.put || t.changed) && !same(cells(t.cells), t.cells)) { gone.push(t.id); continue }
      const next = [mine || t.put ? text(t.source) : t.source, mine || t.changed ? text(t.changedSource) : t.changedSource] as const
      if (!same(next, [t.source, t.changedSource])) await q(`UPDATE "CoworkerRegisterRow" SET "source" = $3, "changedSource" = $4 WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, t.id, ...next)
    }
    if (page.length < PAGE) break
    from = page.at(-1)!.id
  }
  await dropRows(q, who.orgId, gone)
}

/** Both as it is kept and as it is shown: a day is typed the Indian way and kept another. */
function holds(c: Column | undefined, v: Cell, m: Marks): boolean {
  if (v === null || typeof v === 'boolean') return false
  const written = String(shown(c?.kind ?? 'text', v))
  return !same(wipeAny([v], m.read, m.sum, 'loose'), [v]) || wipeText(written, m.read, m.sum) !== written
}
