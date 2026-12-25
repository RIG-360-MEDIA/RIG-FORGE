/**
 * Taking a change back. The tool that made the change says what would take it back, at the moment it happened, and that
 * stands with the step. When the person presses "Undo" it becomes an action of its own: they see exactly what will
 * happen, say yes to it like to any other, and it is in the record. It works after the job has ended too.
 */
import { randomUUID } from 'node:crypto'

import { actionHash } from './canonical'
import type { CoworkerDb, Query } from './db'
import { JOB_FAMILY } from './job-family'
import { noHidden } from './letters'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import type { ToolOutcome, ToolRegistry } from './tools'

export interface WayBack { tool: string; action: string; args: unknown; risk: 'C' | 'X'; summary: string; /** How the change left the thing. */ still?: unknown }
export type UndoFailure = 'not-found' | 'nothing-to-undo' | 'already-undone' | 'too-old'
export type UndoAsked = { ok: true; id: string } | { ok: false; why: UndoFailure }

export const UNDO_DAYS = 30
const CARD_HOURS = 24
/** A hundred files moved, each with two long paths. One text of its own stays short: a whole letter is no way back. */
const [MOST_CHARS, MOST_TEXT] = [160_000, 20_000]
const longText = (v: unknown): boolean => typeof v === 'string' ? v.length > MOST_TEXT : typeof v === 'object' && v !== null && Object.values(v).some(longText)
const PROOF_CHARS = 200

/** One plain line, for the person: a number the service gave, or when it took it. */
export function proofLine(v: unknown): string | null {
  const s = typeof v === 'string' ? noHidden(v, ' ').replace(/\s+/g, ' ').trim() : ''
  return s === '' ? null : s.length > PROOF_CHARS ? `${s.slice(0, PROOF_CHARS - 1)}…` : s
}

/**
 * Only a change inside the firm has a way back, and only another change or a delete is one: a second message does not take
 * back the first. Without a look at what others changed since, there is none either: an undo may never wipe their work.
 */
export function wayBackOf(tools: ToolRegistry, risk: string, undo: ToolOutcome['undo']): WayBack | null {
  if (!undo || risk !== 'C') return null
  const def = tools.find(undo.tool, undo.action)
  const args = def?.args.safeParse(undo.args)
  if (!def || !args?.success || (def.risk !== 'C' && def.risk !== 'X') || def.outsideFirm?.(args.data) || def.refuse?.(args.data)) return null
  if (!guarded(tools, undo)) return null
  const kept = [args.data, undo.still ?? null]
  if (longText(kept) || JSON.stringify(kept).length > MOST_CHARS) return null
  return { tool: undo.tool, action: undo.action, args: args.data, risk: def.risk, summary: def.summary(args.data), ...(undo.still === undefined ? {} : { still: undo.still }) }
}

/** The tool said how the change left the thing, and the way back can look whether it is still so. */
export const guarded = (tools: ToolRegistry, undo: NonNullable<ToolOutcome['undo']>): boolean => undo.still !== undefined && undo.still !== null && tools.find(undo.tool, undo.action)?.changedSince !== undefined

interface Step { id: string; undoes: string | null; jobId: string; requestKey: string; summary: string; status: string; finishedAt: Date | null; wayBack: WayBack | null; coworkerId: string; projectId: string | null }

/**
 * Who must agree to taking a step back. Where a firm wants a senior's yes for a change, taking that change back is one too,
 * whatever the way back is called. The step itself comes first (for "put it back": the first change, then its undo), then
 * a rule on the way back. One card has one senior: the first that is named.
 */
export async function seniorOfUndo(q: Query, orgId: string, userId: string, a: { tool: string; action: string; undoes: string }, now: Date): Promise<string | null> {
  const [r] = await q<{ seniorUserId: string }>(
    `WITH n AS (SELECT f."tool", f."action", CASE WHEN f."id" = s."id" THEN 2 ELSE 1 END AS "at" FROM "CoworkerAction" s JOIN "CoworkerAction" f ON f."organizationId" = s."organizationId" AND f."id" IN (s."id", s."undoes") WHERE s."organizationId" = $1 AND s."id" = $3
       UNION ALL SELECT $4::text, $5::text, 3)
     SELECT r."seniorUserId" FROM n JOIN "CoworkerRule" r ON r."organizationId" = $1 AND r."kind" = 'senior' AND r."tool" = n."tool" AND r."action" = n."action" AND (r."userId" IS NULL OR r."userId" = $2)
       AND r."revokedAt" IS NULL AND (r."expiresAt" IS NULL OR r."expiresAt" > $6::timestamptz) ORDER BY n."at", r."id" LIMIT 1`, orgId, userId, a.undoes, a.tool, a.action, now.toISOString())
  return r?.seniorUserId ?? null
}

/** The person pressed "Undo". Nothing happens yet: the card with the exact change back waits for their yes. `tellSenior`: rings the bell of whoever must agree to it. */
export async function askUndo(db: CoworkerDb, who: Person, actionId: string, now = new Date(), tellSenior?: (q: Query, job: { id: string; organizationId: string; userId: string; coworkerId: string }, now: Date) => Promise<void>): Promise<UndoAsked> {
  return db.tx(async (q): Promise<UndoAsked> => {
    const [ref] = await q<{ jobId: string }>(`SELECT a."jobId" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId" WHERE a."organizationId" = $1 AND a."id" = $2 AND j."userId" = $3`, who.orgId, actionId, who.userId)
    if (!ref) return { ok: false, why: 'not-found' }
    // The job first, then the step, like everywhere else.
    await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, who.orgId, ref.jobId)
    const read = async (id: string): Promise<Step | undefined> => (await q<Step>(`SELECT a."id", a."undoes", a."jobId", a."requestKey", a."summary", a."status", a."finishedAt", a."wayBack", j."coworkerId", j."projectId" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId" WHERE a."organizationId" = $1 AND a."id" = $2 FOR UPDATE OF a`, who.orgId, id))[0]
    const pressed = await read(actionId)
    const above = pressed?.undoes ? await read(pressed.undoes) : undefined
    // Taken back and put back: it is the first step that stands again, so that is what is taken back now, wherever they pressed.
    const s = above?.undoes ? await read(above.undoes) : pressed
    if (!s || s.status !== 'done' || !s.wayBack) return { ok: false, why: 'nothing-to-undo' }
    const [had] = await q<{ id: string; status: string; expiresAt: Date | null }>(`SELECT "id","status","expiresAt" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "undoes" = $2 AND "againAt" IS NULL AND "status" IN ('waiting','approved','running','done','unsure') LIMIT 1`, who.orgId, s.id)
    // A card that ran out and was not cleared away yet is of no use: they get a new one.
    const ranOut = had?.status === 'waiting' && had.expiresAt !== null && now >= had.expiresAt
    if (ranOut) await q(`UPDATE "CoworkerAction" SET "status" = 'expired', "reason" = 'expired', "finishedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, had.id, now.toISOString())
    else if (had?.status === 'waiting') return { ok: true, id: had.id }
    else if (had) return { ok: false, why: 'already-undone' }
    if (!s.finishedAt || now.getTime() - s.finishedAt.getTime() > UNDO_DAYS * 86_400_000) return { ok: false, why: 'too-old' }
    // What was put back last left the thing as it is now, so its way back fits, and that of the first time may not.
    const [last] = await q<{ wayBack: WayBack }>(`SELECT b."wayBack" FROM "CoworkerAction" b JOIN "CoworkerAction" u ON u."organizationId" = b."organizationId" AND u."id" = b."undoes" WHERE b."organizationId" = $1 AND u."undoes" = $2 AND b."status" = 'done' AND b."wayBack" IS NOT NULL ORDER BY b."finishedAt" DESC LIMIT 1`, who.orgId, s.id)
    const { tool, action, args, risk, summary } = last?.wayBack ?? s.wayBack
    const id = randomUUID()
    const senior = await seniorOfUndo(q, who.orgId, who.userId, { tool, action, undoes: s.id }, now)
    const hash = actionHash({ orgId: who.orgId, userId: who.userId, projectId: s.projectId, coworkerId: s.coworkerId, jobId: s.jobId, tool, action, args })
    await q(
      `INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","reason","needsStepUp","expiresAt","createdAt","undoes","seniorUserId")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,'waiting','undo',$11::boolean,$12::timestamptz,$13::timestamptz,$14,$15)`,
      id, who.orgId, s.jobId, `undo:${id}`, tool, action, risk, JSON.stringify(args), hash, `Take back "${s.summary.slice(0, 300)}": ${summary}`.slice(0, 2000),
      risk === 'X' || senior !== null, new Date(now.getTime() + CARD_HOURS * 3_600_000).toISOString(), now.toISOString(), s.id, senior,
    )
    await appendRecord(q, { orgId: who.orgId, event: 'asked', jobId: s.jobId, actionId: id, actorId: who.userId, summary: `Undo of step ${s.requestKey}: ${summary}`, contentHash: hash }, now)
    const [root] = senior !== null && tellSenior ? await q<{ id: string; coworkerId: string }>(`${JOB_FAMILY} SELECT r."id", j."coworkerId" FROM root r JOIN "CoworkerJob" j ON j."organizationId" = $1 AND j."id" = r."id"`, who.orgId, s.jobId) : []
    if (root) await tellSenior!(q, { ...root, organizationId: who.orgId, userId: who.userId }, now)
    return { ok: true, id }
  })
}

export const NOT_UNDONE = 'That could not be taken back. Everything is as it was before you pressed Undo.'
/** A line in the talk the person reads, also when a helper did the step: they do not see the talk of a helper. */
export async function tellPerson(q: Query, job: { organizationId: string; id: string }, text: string, now: Date): Promise<void> {
  const [root] = await q<{ id: string }>(`${JOB_FAMILY} SELECT "id" FROM root`, job.organizationId, job.id)
  await q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt") VALUES ($1,$2,$3,'note',$4,NULL,$5::timestamptz)`, randomUUID(), job.organizationId, root?.id ?? job.id, text, now.toISOString())
}

/** The coworker must not go on as if the change still stood. It reads this before its next step, or when the person writes again. */
export async function tellUndone(q: Query, job: { organizationId: string; id: string }, undoneId: string, now: Date): Promise<void> {
  const step = async (id: string): Promise<{ requestKey: string; summary: string; undoes: string | null } | undefined> => (await q<{ requestKey: string; summary: string; undoes: string | null }>(`SELECT "requestKey","summary","undoes" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, id))[0]
  const undone = await step(undoneId)
  // An undo was itself taken back: the first change stands again, and may be undone once more. It never goes deeper: see askUndo.
  const again = Boolean(undone?.undoes)
  const s = undone?.undoes ? await step(undone.undoes) : undone
  if (!s) return
  if (again) await q(`UPDATE "CoworkerAction" SET "againAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, undoneId, now.toISOString())
  const [root] = await q<{ id: string }>(`${JOB_FAMILY} SELECT "id" FROM root`, job.organizationId, job.id)
  const add = (jobId: string, step: string | null, text: string): Promise<unknown> => q(
    `INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt","news") VALUES ($1,$2,$3,'news',$4,NULL,$5::timestamptz,$6::jsonb)`,
    randomUUID(), job.organizationId, jobId, text, now.toISOString(), JSON.stringify(again ? { step, state: 'done', again: true } : { step, state: 'failed', undone: true }))
  const what = s.summary.slice(0, 300)
  if (again) {
    await add(job.id, s.requestKey, `The person put this back as it was after your step: ${what} (step ${s.requestKey}). It counts as done again.`)
    if (root && root.id !== job.id) await add(root.id, null, `The person put this back: ${what}. It counts as done again.`)
    return
  }
  await add(job.id, s.requestKey, `The person took this back: ${what} (step ${s.requestKey}). It counts as not done. Do not do it again unless they ask for it.`)
  if (root && root.id !== job.id) await add(root.id, null, `The person took this back: ${what}. It counts as not done.`)
}
