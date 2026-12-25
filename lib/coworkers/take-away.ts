/**
 * Taking a whole talk away, or only its steps: the job with every helper under it, and everything that hangs on them. Used
 * by the clean-up, by a person who deletes a talk, and after a restore. It never touches a job that is still at work, that
 * waits for a yes, or that is kept on purpose.
 */
import type { CoworkerDb, Query } from './db'
import { HELD, holdsFast, type KeepFailure } from './keep'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { here, presentTables, quoted, type Present } from './tables'
import { FINISHED } from './wake'

export type Tables = ReadonlyMap<string, Present>
export const jobLink = (jobId: string): string => `/dashboard/coworkers?job=${encodeURIComponent(jobId)}`

/** The job, its helpers, and the jobs that only read over what they made. Older ones first, as they are locked everywhere. */
const FAMILY = `WITH RECURSIVE own AS (
    SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2
    UNION SELECT c."id" FROM "CoworkerJob" c JOIN own t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1),
  tree AS (SELECT "id" FROM own UNION SELECT c."id" FROM "CoworkerJob" c WHERE c."organizationId" = $1 AND c."checkId" IN (SELECT l."id" FROM "CoworkerLookOver" l WHERE l."organizationId" = $1 AND l."jobId" IN (SELECT "id" FROM own)))`

/** Locks them all. Null when one of them is still needed. */
async function restingFamily(q: Query, orgId: string, root: string, wait: boolean): Promise<string[] | null | 'on-hold'> {
  await holdsFast(q, orgId)
  const top = await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "parentJobId" IS NULL FOR UPDATE ${wait ? '' : 'SKIP LOCKED'}`, orgId, root)
  if (top.length === 0) return null
  const rows = await q<{ id: string; status: string; held: boolean }>(`${FAMILY} SELECT j."id", j."status", ${HELD('j')} AS "held" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" IN (SELECT "id" FROM tree) ORDER BY j."createdAt", j."id" FOR UPDATE OF j`, orgId, root)
  if (rows.some((r) => r.held)) return 'on-hold'
  if (rows.some((r) => !FINISHED.includes(r.status))) return null
  const ids = rows.map((r) => r.id)
  const open = await q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]) AND "status" IN ('waiting','approved','running') LIMIT 1`, orgId, ids)
  const sent = await q(`SELECT 1 AS x FROM "CoworkerCommand" WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]) AND "status" IN ('ready','sent','going') LIMIT 1`, orgId, ids)
  return open.length > 0 || sent.length > 0 ? null : ids
}

export interface TakeOptions { tables: Tables; /** Waits for the lock instead of leaving the job for later. */ wait?: boolean; /** Only when it last changed before this. Asked again under the lock. */ before?: string | null }

const stillOld = async (q: Query, orgId: string, root: string, before: string | null | undefined): Promise<boolean> =>
  !before || (await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "updatedAt" < $3::timestamptz`, orgId, root, before)).length === 1

/** The talk with everything in it. False: nothing was touched. */
export async function takeTalk(q: Query, orgId: string, root: string, o: TakeOptions): Promise<boolean | 'on-hold'> {
  const ids = await restingFamily(q, orgId, root, o.wait ?? false)
  if (ids === 'on-hold') return ids
  if (!ids || !(await stillOld(q, orgId, root, o.before))) return false
  await q(`DELETE FROM "CoworkerOpened" WHERE "organizationId" = $1 AND "actionId" IN (SELECT "id" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]))`, orgId, ids)
  for (const [name] of here(o.tables, (r) => r.talk === 'gone')) await q(`DELETE FROM ${quoted(name)} WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[])`, orgId, ids)
  await dropBells(q, orgId, o.tables, ids)
  // In one go: the database looks at who hangs on whom only at the end.
  await q(`DELETE FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, orgId, ids)
  return true
}

/** Forge's bell holds the first words of a job. */
async function dropBells(q: Query, orgId: string, tables: Tables, ids: readonly string[]): Promise<void> {
  if (await hasBell(q)) await q(`DELETE FROM "Notification" WHERE "organizationId" = $1 AND "linkTo" = ANY($2::text[])`, orgId, ids.map(jobLink))
}
export const hasBell = async (q: Query): Promise<boolean> => (await q<{ t: string | null }>(`SELECT to_regclass('"Notification"')::text AS t`))[0]?.t != null

/** Only what was done on the way. The question, the answer, the talk and the files stay, and it can never go on again. */
export async function takeSteps(q: Query, orgId: string, root: string, now: Date, o: TakeOptions): Promise<boolean | 'on-hold'> {
  const ids = await restingFamily(q, orgId, root, o.wait ?? false)
  if (ids === 'on-hold') return ids
  if (!ids || !(await stillOld(q, orgId, root, o.before))) return false
  await q(`DELETE FROM "CoworkerOpened" WHERE "organizationId" = $1 AND "actionId" IN (SELECT "id" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]))`, orgId, ids)
  for (const [name, r] of here(o.tables, (x) => x.steps !== undefined)) {
    await (r.steps === 'blank' ? q(`UPDATE ${quoted(name)} SET ${r.blanks!} WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[])`, orgId, ids) : q(`DELETE FROM ${quoted(name)} WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[])`, orgId, ids))
  }
  await q(`UPDATE "CoworkerMessage" SET "extra" = NULL WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]) AND "extra" IS NOT NULL`, orgId, ids)
  // The day it last changed stays as it was: it says how old the talk is.
  await q(`UPDATE "CoworkerJob" SET "stepsGoneAt" = COALESCE("stepsGoneAt", $3::timestamptz), "remembered" = NULL, "brought" = NULL, "shownBy" = NULL WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, orgId, ids, now.toISOString())
  return true
}

/** A person deletes a talk of their own. What it did outside stays done, and the record keeps its short lines for its own time. */
export async function dropTalk(db: CoworkerDb, who: Person, jobId: string, now = new Date()): Promise<{ ok: true } | { ok: false; why: KeepFailure }> {
  return db.tx(async (q) => {
    const [j] = await q<{ status: string }>(`SELECT "status" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "parentJobId" IS NULL AND "checkId" IS NULL`, who.orgId, who.userId, jobId)
    if (!j) return { ok: false as const, why: 'not-found' as const }
    const did = await takeTalk(q, who.orgId, jobId, { tables: await presentTables(q), wait: true })
    if (did !== true) return { ok: false as const, why: did === 'on-hold' ? 'on-hold' as const : 'still-open' as const }
    await appendRecord(q, { orgId: who.orgId, event: 'talk-deleted', jobId, actorId: who.userId, summary: 'the person deleted the talk' }, now)
    return { ok: true as const }
  })
}
