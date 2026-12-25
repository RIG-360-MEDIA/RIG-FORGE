/**
 * An open yes card does not hold up the whole job for ever. When the person writes something new, or nobody has answered
 * for a while, the card is set aside: it stays exactly as it is and still needs their yes, and the coworker goes on with
 * what does not need it. How the card ended is told in a message of its own, so a second run of the job reads the same.
 */
import { randomUUID } from 'node:crypto'

import { z } from 'zod'

import type { CoworkerDb, Query } from './db'
import { appendRecord } from './record'
import { all, T } from './gives'
import { defineAction, NotDoneError, type ActionDef } from './tools'
import { DO_AS_WRITTEN } from './words'

/** So long the coworker waits for a yes before it goes on beside it. */
export const ASIDE_AFTER_MS = 10 * 60_000
/** One page more or less: the rest of the reading does not stand still for it. */
export const READ_ASIDE_AFTER_MS = 2 * 60_000
/** A question, and a plan the person wants to see first, are what the work depends on. */
const HOLDS = `"undoes" IS NULL AND "tool" NOT IN ('person','team','plan')`

/** Cards that are set aside and have ended, but the coworker was not told yet. `j`: the job, as SQL. */
export const ASIDE_NEWS = (org: string, job: string): string =>
  `EXISTS (SELECT 1 FROM "CoworkerAction" n WHERE n."organizationId" = ${org} AND n."jobId" = ${job} AND n."asideAt" IS NOT NULL AND n."asideTold" IS NULL AND n."status" NOT IN ('waiting','approved','running'))`

/** The person wrote: every open card of these jobs is set aside, so that their words are read now and not after the yes. */
export async function setAside(q: Query, orgId: string, jobIds: readonly string[], now: Date): Promise<void> {
  const rows = await q<{ jobId: string }>(
    `UPDATE "CoworkerAction" SET "asideAt" = $3::timestamptz WHERE "organizationId" = $1 AND "jobId" = ANY($2::text[]) AND "status" = 'waiting' AND "asideAt" IS NULL AND ${HOLDS} RETURNING "jobId"`,
    orgId, [...jobIds], now.toISOString())
  await goOn(q, orgId, [...new Set(rows.map((r) => r.jobId))], now)
}

/** Nobody answered for a while: also at night and in repeating jobs the rest gets done. */
export async function setAsideLate(q: Query, orgId: string, now: Date): Promise<number> {
  const jobs = await q<{ id: string }>(
    `SELECT j."id" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."status" = 'waiting' AND j."statusReason" = 'needs-a-yes'
       AND EXISTS (SELECT 1 FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = j."id" AND "status" = 'waiting' AND "asideAt" IS NULL AND ${HOLDS})
       AND NOT EXISTS (SELECT 1 FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = j."id" AND "undoes" IS NULL AND "asideAt" IS NULL AND "status" IN ('waiting','approved','running') AND ("createdAt" > (CASE WHEN "risk" = 'R' THEN $3::timestamptz ELSE $2::timestamptz END) OR "status" <> 'waiting' OR NOT (${HOLDS})))
     ORDER BY j."id" FOR UPDATE`, orgId, new Date(now.getTime() - ASIDE_AFTER_MS).toISOString(), new Date(now.getTime() - READ_ASIDE_AFTER_MS).toISOString())
  for (const j of jobs) await setAside(q, orgId, [j.id], now)
  return jobs.length
}

async function goOn(q: Query, orgId: string, jobIds: readonly string[], now: Date): Promise<void> {
  if (jobIds.length === 0) return
  await q(
    `UPDATE "CoworkerJob" j SET "status" = 'queued', "updatedAt" = $3::timestamptz WHERE j."organizationId" = $1 AND j."id" = ANY($2::text[]) AND j."status" = 'waiting' AND j."statusReason" = 'needs-a-yes'
       AND NOT EXISTS (SELECT 1 FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" = j."id" AND a."undoes" IS NULL AND a."asideAt" IS NULL AND a."status" IN ('waiting','approved','running'))`,
    orgId, [...jobIds], now.toISOString())
}

interface Ended { id: string; requestKey: string; summary: string; status: string; reason: string | null; words: string | null; edited: string[] | null }

/** What it says about one card, as news from Forge. The person's own words stand as theirs. */
export function asideWords(a: Omit<Ended, 'id'>): { text: string; state: 'done' | 'failed' | 'unsure' } {
  const what = `"${a.summary.replace(/\s+/g, ' ').slice(0, 200)}" (step ${a.requestKey})`
  if (a.reason === 'done-by-person') return { state: 'done', text: `About ${what}: the person did this themselves. Do not do it again, and do not say that it is open.${a.words ? ` They wrote: "${a.words}"` : ''}` }
  if (a.status === 'done') return { state: 'done', text: `The person said yes to ${what}, and it is done.${a.edited?.length ? ` They changed the ${a.edited.join(' and the ')} on the card first.` : ''} Do not do it again.` }
  if (a.status === 'unsure') return { state: 'unsure', text: `The person said yes to ${what}, but Forge cannot tell whether it happened. Do not do it again, and tell the person to check.` }
  if (a.status === 'failed') return { state: 'failed', text: `The person said yes to ${what}, but it did not work (${a.reason ?? 'no reason given'}). Nothing was changed.` }
  if (a.status === 'rejected') return { state: 'failed', text: `The person said no to ${what}. Nothing was done.${a.words ? ` They wrote: "${a.words}"\n${DO_AS_WRITTEN} If it needs a yes, Forge asks again.` : ' Do not ask for the same again.'}` }
  if (a.reason === 'withdrawn' || a.reason === 'replaced') return { state: 'failed', text: `The card for ${what} is gone${a.reason === 'replaced' ? ', because you made a new one in its place' : ', because you took it back'}. It was not done.` }
  if (a.status === 'expired') return { state: 'failed', text: `Nobody answered the card for ${what} in time. It was not done. Say so, if it still matters.` }
  return { state: 'failed', text: `The card for ${what} was closed (${a.reason ?? a.status}). It was not done.` }
}

/** Called where the coworker reads what is new, in the same step in the database: told once, and never lost. */
export async function tellAside(q: Query, orgId: string, jobId: string, now: Date): Promise<void> {
  const ended = await q<Ended>(
    `UPDATE "CoworkerAction" SET "asideTold" = $3::timestamptz WHERE "organizationId" = $1 AND "jobId" = $2 AND "asideAt" IS NOT NULL AND "asideTold" IS NULL AND "status" NOT IN ('waiting','approved','running')
     RETURNING "id","requestKey","summary","status","reason","words","edited"`, orgId, jobId, now.toISOString())
  for (const a of [...ended].sort((x, y) => (x.requestKey < y.requestKey ? -1 : 1))) {
    const said = asideWords(a)
    await q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt","news") VALUES ($1,$2,$3,'news',$4,NULL,$5::timestamptz,$6::jsonb)`,
      randomUUID(), orgId, jobId, said.text, now.toISOString(), JSON.stringify({ step: a.requestKey, state: said.state, aside: true, ...(a.status === 'rejected' && said.state === 'failed' ? { no: true } : {}) }))
  }
}

/** A card the coworker made and nobody answered: closed for good, so an old yes can never cover new words. */
export async function closeAside(q: Query, a: { orgId: string; jobId: string; id: string; by: string; why: 'withdrawn' | 'replaced' }, now: Date): Promise<boolean> {
  const [gone] = await q<{ summary: string; hash: string }>(
    `UPDATE "CoworkerAction" SET "status" = 'cancelled', "reason" = $4, "finishedAt" = $5::timestamptz WHERE "organizationId" = $1 AND "jobId" = $2 AND "id" = $3 AND "status" = 'waiting' AND "asideAt" IS NOT NULL RETURNING "summary","hash"`,
    a.orgId, a.jobId, a.id, a.why, now.toISOString())
  if (gone) await appendRecord(q, { orgId: a.orgId, event: 'cancelled', jobId: a.jobId, actionId: a.id, actorId: a.by, summary: `${gone.summary} (${a.why})`, contentHash: gone.hash }, now)
  return gone !== undefined
}

/** A helper is done, and only reading of its own still waits for a yes: those cards are closed. False when anything else waits, or was answered just now. */
export async function closeReads(q: Query, a: { orgId: string; jobId: string; by: string }, now: Date): Promise<boolean> {
  const open = await q<{ id: string; risk: string; status: string; aside: boolean }>(`SELECT "id","risk","status","asideAt" IS NOT NULL AS "aside" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "undoes" IS NULL AND "status" IN ('waiting','approved','running') FOR UPDATE`, a.orgId, a.jobId)
  // None left: they were closed or answered before, and the coworker heard of it.
  if (open.some((o) => o.risk !== 'R' || o.status !== 'waiting' || !o.aside)) return false
  for (const o of open) await closeAside(q, { orgId: a.orgId, jobId: a.jobId, id: o.id, by: a.by, why: 'withdrawn' }, now)
  await q(`UPDATE "CoworkerAction" SET "asideTold" = $3::timestamptz WHERE "organizationId" = $1 AND "jobId" = $2 AND "id" = ANY($4::text[])`, a.orgId, a.jobId, now.toISOString(), open.map((o) => o.id))
  return true
}

/** `person.withdraw`: the coworker takes its own card back. It can only take a question away, never answer one. */
export const withdrawAction = (db: CoworkerDb, now: () => number = Date.now): ActionDef<never> => defineAction({
  risk: 'D', returns: all({ gone: T }), args: z.strictObject({ step: z.string().trim().regex(/^t\d+c\d+$/).describe('The step of the card, such as t3c0') }),
  describe: 'Take back a card of yours that still waits, because what the person wrote since changes it. Then ask anew with the right details.',
  summary: (a) => `Take back the card of step ${a.step}`,
  run: async (a, c) => db.tx(async (q) => {
    await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, c.orgId, c.jobId)
    const [card] = await q<{ id: string; status: string; aside: boolean; summary: string }>(`SELECT "id","status","asideAt" IS NOT NULL AS "aside","summary" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "requestKey" = $3`, c.orgId, c.jobId, a.step)
    if (!card || !card.aside) throw new NotDoneError('no-such-card: only a card of yours that still waits can be taken back')
    if (!(await closeAside(q, { orgId: c.orgId, jobId: c.jobId, id: card.id, by: c.coworkerId, why: 'withdrawn' }, new Date(now())))) throw new NotDoneError('already-answered: the person was faster. You hear at your next step what they said')
    return { result: { gone: card.summary }, outsideText: false }
  }),
}) as unknown as ActionDef<never>
