/** Rows of a register as they stand, and who put them in. */
import type { Query } from './db'
import { namesFor } from './mates'
import type { LiveRow } from './register-find'
import type { Register } from './register-store'
import type { Cell } from './register-values'

/** All rows that can be seen. `state`: only the open or the closed ones. */
export const rowsOf = (q: Query, r: Register, state: 'open' | 'closed' | 'all'): Promise<LiveRow[]> => q<LiveRow>(
  `SELECT "id","no","cells","state","ver","source","byUserId","byCoworkerId","createdAt","changedByUserId","changedByCoworkerId","changedSource","changedAt" FROM "CoworkerRegisterRow"
   WHERE "organizationId" = $1 AND "registerId" = $2 AND "state" <> 'gone' AND ($3 = 'all' OR "state" = $3) ORDER BY "no"`, r.organizationId, r.id, state)

export type Names = (userId: string, coworkerId: string | null) => string
/** "Asha, with Research": the person, and the coworker that did it for them. */
export async function namesIn(q: Query, orgId: string, userIds: readonly string[]): Promise<Names> {
  const people = new Map((await q<{ id: string; name: string | null }>(`SELECT "id","name" FROM "User" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, orgId, [...new Set(userIds)])).map((u) => [u.id, u.name]))
  const mate = await namesFor(q, orgId)
  return (userId, coworkerId) => `${people.get(userId) ?? 'Someone who left'}${coworkerId ? `, with ${mate(coworkerId)}` : ''}`
}

export interface RowChange { at: Date; kind: string; byUserId: string; byCoworkerId: string | null; source: string | null; before: Cell[] | null; stateBefore: string; ver: number }
/** Everything that happened to one row, the newest first, each with the values from before it. */
export const changesOf = (q: Query, r: Register, rowId: string): Promise<RowChange[]> => q<RowChange>(
  `SELECT "at","kind","byUserId","byCoworkerId","source","before","stateBefore","ver" FROM "CoworkerRegisterChange" WHERE "organizationId" = $1 AND "registerId" = $2 AND "rowId" = $3 ORDER BY "ver" DESC LIMIT 200`, r.organizationId, r.id, rowId)
