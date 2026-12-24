/**
 * Writing into a register: adding, changing and closing rows, and taking that back. One call is one step of the database, so
 * a program that dies in the middle leaves either all of it or nothing. The register is held meanwhile: two jobs that add at
 * the same moment come one after the other, and the second one sees what the first put in.
 */
import { randomUUID } from 'node:crypto'

import type { Query } from './db'
import type { Person } from './passkeys'
import { planOf, readRows, type Plan, type PutAsk, type Standing } from './register-plan'
import { findRegister, MOST_ROWS, usedByJob, type By, type Register } from './register-store'
import { keyWords, type Cell } from './register-values'
import { NotDoneError } from './tools'

const MOST_NAMED = 100
const MOST_TOLD = 20

export interface Done { register: string; added: number; changed: number; closed: number; reopened: number; new: string[]; alreadyThere: number; differs: Plan['differs']; closedThere: string[]; notThere: string[]; notTaken: Plan['notTaken']; rowsNow: number; note?: string }

/** Works out what would happen, without writing. */
export async function wouldPut(q: Query, r: Register, ask: PutAsk): Promise<Plan> {
  const read = readRows(r.columns, ask)
  const there = await q<Standing>(
    `SELECT "id","no","keyHash","cells","state","ver" FROM "CoworkerRegisterRow" WHERE "organizationId" = $1 AND "registerId" = $2 AND "keyHash" = ANY($3::text[]) AND "state" <> 'gone'`, r.organizationId, r.id, read.given.map((g) => g.keyHash))
  return planOf(r.columns, ask, read, there)
}
export const changesNothing = (p: Plan): boolean => p.fresh.length === 0 && p.updates.length === 0

/** `r` is held by `findRegister(…, { change: true })` in the same step of the database. */
export async function putRows(q: Query, r: Register, ask: PutAsk, by: By, now: Date): Promise<Done> {
  const before = await stepOf(q, r, by.stepId)
  // The same step a second time: it is told what it did the first time, and does nothing.
  if (before) return before
  const plan = await wouldPut(q, r, ask)
  const have = await countRows(q, r)
  if (have + plan.fresh.length > MOST_ROWS) throw new NotDoneError(`the register "${r.name}" holds ${have} rows and takes at most ${MOST_ROWS}, so ${plan.fresh.length} more do not fit. Nothing was put in. Begin a new register, such as one for each year`)
  const at = now.toISOString()
  const fresh = plan.fresh.map((f, i) => ({ id: randomUUID(), no: r.nextNo + i, keyHash: f.keyHash, cells: f.cells, source: f.source }))
  if (fresh.length > 0) {
    await q(
      `INSERT INTO "CoworkerRegisterRow" ("id","organizationId","registerId","no","keyHash","cells","source","byUserId","byCoworkerId","jobId","createdAt","changedByUserId","changedByCoworkerId","changedSource","changedAt")
       SELECT x."id", $1, $2, x."no", x."keyHash", x."cells", x."source", $3, $4, $5, $6::timestamptz, $3, $4, x."source", $6::timestamptz FROM jsonb_to_recordset($7::jsonb) AS x("id" text, "no" int, "keyHash" text, "cells" jsonb, "source" text)`,
      r.organizationId, r.id, by.userId, by.coworkerId, by.jobId, at, JSON.stringify(fresh))
  }
  await writeOver(q, r, plan.updates.map((u) => ({ id: u.row.id, cells: u.cells, state: u.state, source: u.source })), by, at)
  await keepOld(q, r, [
    ...fresh.map((f) => ({ rowId: f.id, kind: 'added', before: null, stateBefore: 'gone', ver: 1, source: f.source })),
    ...plan.updates.map((u) => ({ rowId: u.row.id, kind: u.kind, before: u.row.cells, stateBefore: u.row.state, ver: u.row.ver + 1, source: u.source })),
  ], by, at)
  if (!changesNothing(plan)) await touched(q, r, fresh.length, by, at)
  await usedByJob(q, r, by.jobId)
  const count = (kind: string): number => plan.updates.filter((u) => u.kind === kind).length
  return {
    register: r.name, added: fresh.length, changed: count('changed'), closed: count('closed'), reopened: count('reopened'), new: fresh.slice(0, MOST_NAMED).map((f) => keyWords(r.columns, f.cells)),
    alreadyThere: plan.same, differs: plan.differs.slice(0, MOST_TOLD), closedThere: plan.closedThere.slice(0, MOST_TOLD), notThere: plan.notThere.slice(0, MOST_TOLD), notTaken: plan.notTaken.slice(0, MOST_TOLD), rowsNow: have + fresh.length,
  }
}

const countRows = async (q: Query, r: Register): Promise<number> => (await q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerRegisterRow" WHERE "organizationId" = $1 AND "registerId" = $2 AND "state" <> 'gone'`, r.organizationId, r.id))[0]!.n

interface Over { id: string; cells: Cell[]; state: string; source: string | null; keyHash?: string }
export async function writeOver(q: Query, r: Register, rows: readonly Over[], by: By, at: string): Promise<void> {
  if (rows.length === 0) return
  await q(
    `UPDATE "CoworkerRegisterRow" t SET "cells" = x."cells", "state" = x."state", "keyHash" = COALESCE(x."keyHash", t."keyHash"), "ver" = t."ver" + 1, "changedByUserId" = $3, "changedByCoworkerId" = $4, "changedSource" = x."source", "changedAt" = $5::timestamptz
     FROM jsonb_to_recordset($6::jsonb) AS x("id" text, "cells" jsonb, "state" text, "source" text, "keyHash" text) WHERE t."organizationId" = $1 AND t."registerId" = $2 AND t."id" = x."id"`,
    r.organizationId, r.id, by.userId, by.coworkerId, at, JSON.stringify(rows))
}
interface Old { rowId: string; kind: string; before: Cell[] | null; stateBefore: string; ver: number; source: string | null }
export async function keepOld(q: Query, r: Register, rows: readonly Old[], by: By, at: string): Promise<void> {
  if (rows.length === 0) return
  await q(
    `INSERT INTO "CoworkerRegisterChange" ("id","organizationId","registerId","rowId","stepId","kind","before","stateBefore","ver","source","byUserId","byCoworkerId","jobId","at")
     SELECT x."id", $1, $2, x."rowId", $3, x."kind", NULLIF(x."before", 'null'::jsonb), x."stateBefore", x."ver", x."source", $4, $5, $6, $7::timestamptz FROM jsonb_to_recordset($8::jsonb) AS x("id" text, "rowId" text, "kind" text, "before" jsonb, "stateBefore" text, "ver" int, "source" text)`,
    r.organizationId, r.id, by.stepId, by.userId, by.coworkerId, by.jobId, at, JSON.stringify(rows.map((x) => ({ id: randomUUID(), ...x }))))
}
/** The register is from now on as private as the job that wrote into it. */
export async function touched(q: Query, r: Register, added: number, by: By, at: string): Promise<void> {
  await q(
    `UPDATE "CoworkerRegister" SET "nextNo" = "nextNo" + $3::int, "changedAt" = $4::timestamptz, "label" = GREATEST("label", COALESCE((SELECT j."label" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" = $5), 0)) WHERE "organizationId" = $1 AND "id" = $2`,
    r.organizationId, r.id, added, at, by.jobId)
}

interface Did { rowId: string; no: number; kind: string; before: Cell[] | null; stateBefore: string; ver: number; cells: Cell[]; state: string; now: number; keyHash: string }
/** What one step did, row by row, next to how these rows are now. */
const didBy = (q: Query, r: Register, stepId: string): Promise<Did[]> => q<Did>(
  `SELECT c."rowId", c."kind", c."before", c."stateBefore", c."ver", t."no", t."cells", t."state", t."ver" AS "now", t."keyHash" FROM "CoworkerRegisterChange" c JOIN "CoworkerRegisterRow" t ON t."id" = c."rowId" AND t."organizationId" = $1
   WHERE c."organizationId" = $1 AND c."registerId" = $2 AND c."stepId" = $3 ORDER BY t."no"`, r.organizationId, r.id, stepId)

async function stepOf(q: Query, r: Register, stepId: string): Promise<Done | null> {
  const did = await didBy(q, r, stepId)
  if (did.length === 0) return null
  const of = (kind: string): Did[] => did.filter((d) => d.kind === kind)
  return {
    register: r.name, added: of('added').length, changed: of('changed').length, closed: of('closed').length, reopened: of('reopened').length, new: of('added').slice(0, MOST_NAMED).map((d) => keyWords(r.columns, d.cells)),
    alreadyThere: 0, differs: [], closedThere: [], notThere: [], notTaken: [], rowsNow: await countRows(q, r), note: 'This step was done already; nothing was put in a second time.',
  }
}
export const stepHappened = async (q: Query, orgId: string, stepId: string): Promise<boolean> => (await q(`SELECT 1 AS x FROM "CoworkerRegisterChange" WHERE "organizationId" = $1 AND "stepId" = $2 LIMIT 1`, orgId, stepId)).length > 0

// --- taking a step back -------------------------------------------------------------------------------------------------

export interface Back { register: string; step: string }
/** Who changed one of these rows since? Null: nobody, so the step can be taken back. */
export async function rowsSince(q: Query, who: Person, a: Back): Promise<string | null> {
  let r: Register
  try { r = await findRegister(q, who, a.register) } catch (e) { if (e instanceof NotDoneError) return 'the register is not there any more, or you may not change it'; throw e }
  return sinceIn(q, r, await didBy(q, r, a.step))
}
async function sinceIn(q: Query, r: Register, did: readonly Did[]): Promise<string | null> {
  const name = (rows: readonly Did[]): string => `${rows.slice(0, 5).map((d) => keyWords(r.columns, d.cells)).join('; ')}${rows.length > 5 ? ` and ${rows.length - 5} more` : ''}`
  const other = did.filter((d) => d.now !== d.ver)
  if (other.length > 0) return `${other.length} of the ${did.length} rows ${other.length === 1 ? 'was' : 'were'} changed in between: ${name(other)}`
  // A row that comes back needs its place: its key may have been put in anew.
  const back = did.filter((d) => d.state === 'gone' && d.stateBefore !== 'gone')
  const taken = back.length === 0 ? [] : await q<{ keyHash: string }>(`SELECT "keyHash" FROM "CoworkerRegisterRow" WHERE "organizationId" = $1 AND "registerId" = $2 AND "state" <> 'gone' AND "keyHash" = ANY($3::text[])`, r.organizationId, r.id, back.map((d) => d.keyHash))
  return taken.length > 0 ? `these stand in the register again already: ${name(back.filter((d) => taken.some((t) => t.keyHash === d.keyHash)))}` : null
}

/** Every row of that step as it was before it. It never writes over what somebody changed since. */
export async function putBack(q: Query, who: Person, a: Back, by: By, now: Date): Promise<{ register: string; rows: number }> {
  const r = await findRegister(q, who, a.register, { change: true })
  if (await stepHappened(q, r.organizationId, by.stepId)) return { register: r.name, rows: (await didBy(q, r, by.stepId)).length }
  const did = await didBy(q, r, a.step)
  if (did.length === 0) throw new NotDoneError('there is nothing of this step to take back')
  const since = await sinceIn(q, r, did)
  if (since !== null) throw new NotDoneError(`nothing was taken back: ${since}`)
  const at = now.toISOString()
  // What was put in goes out of sight; what was changed gets its old values and its old state. A key that was forgotten since stays as it is now.
  const old = (d: Did): Cell[] => d.before?.map((v, k) => (v === null && r.columns[k]?.key ? d.cells[k] ?? null : v)) ?? d.cells
  await writeOver(q, r, did.map((d) => ({ id: d.rowId, cells: old(d), state: d.stateBefore, source: 'taken back' })), by, at)
  await keepOld(q, r, did.map((d) => ({ rowId: d.rowId, kind: 'put-back', before: d.cells, stateBefore: d.state, ver: d.ver + 1, source: 'taken back' })), by, at)
  await touched(q, r, 0, by, at)
  return { register: r.name, rows: did.length }
}
