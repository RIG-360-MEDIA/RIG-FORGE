/** The bell in Forge (T32). At most one unread note for each job and person, and only as often as they chose. */
import { randomUUID } from 'node:crypto'

import type { Query } from './db'
import { namesFor } from './mates'
import { noticesOf } from './notices'
import { cutText } from './record'
import { bellWords, firstCard, standOf } from './stand'
import { nothingNew } from './standing'

/** A job the person just started is on their screen; one that has run a while, or started by itself, is not. */
const LONG_MS = 2 * 60_000
type What = 'done' | 'failed' | 'needs-a-yes' | 'stands-still'
/** Forge has no kind of its own for this yet, and an unknown one would not show. */
const KIND = { done: 'TASK_DONE', failed: 'TASK_OVERDUE', 'needs-a-yes': 'ADMIN_MESSAGE', 'stands-still': 'ADMIN_MESSAGE' } as const
interface BellJob { id: string; organizationId: string; userId: string; coworkerId: string; goal: string; scheduleId: string | null; mailStartId?: string | null; createdAt: Date }

export async function bell(q: Query, job: BellJob, what: What, now: Date, first = ''): Promise<void> {
  if (what === 'needs-a-yes') await bellSeniors(q, job, now)
  if (!job.scheduleId && !job.mailStartId && now.getTime() - job.createdAt.getTime() < LONG_MS) return
  // `first`: it did not work before and does now. Who heard the one hears the other, also when nothing is new.
  if (what === 'done' && first === '' && job.scheduleId && (await nothingNew(q, job.organizationId, job.id))) return
  // Forge started it for itself. If it found something, a card is there.
  // For a card of a work board the board tells it; only a yes is still asked for by the job itself.
  if ((await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND ("standing"->>'kind' IN ('wording','book') OR ("standing"->>'kind' = 'board' AND $3 <> 'needs-a-yes'))`, job.organizationId, job.id, what)).length > 0) return
  const mine = what === 'needs-a-yes' ? await firstCard(q, job.organizationId, job.id, job.userId) : null
  // Only someone else is asked: there is nothing for this person to do.
  if (what === 'needs-a-yes' && !mine) return
  const [end] = await q<{ status: string; answer: string | null }>(`SELECT "status","answer" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id)
  // A run in which everything was refused says "done" of itself. Who calls the bell knows better.
  const stand = what === 'needs-a-yes' ? 'you' : what === 'failed' && end?.status === 'done' ? 'failed' : standOf(end ?? { status: what, answer: null }, false)
  const words = what === 'stands-still' ? 'cannot go on without you' : bellWords(stand, mine)
  const name = (await namesFor(q, job.organizationId))(job.coworkerId)
  await note(q, { orgId: job.organizationId, userId: job.userId }, KIND[what], `${name} ${words}`, first + cutText(job.goal.replace(/\s+/g, ' '), 140), `/dashboard/coworkers?job=${encodeURIComponent(job.id)}`, now)
}

/** `job`: the one the person started. */
export async function bellSeniors(q: Query, job: Pick<BellJob, 'id' | 'organizationId' | 'userId' | 'coworkerId'>, now: Date): Promise<void> {
  const name = (await namesFor(q, job.organizationId))(job.coworkerId)
  for (const s of await seniorsAsked(q, job)) await note(q, { orgId: job.organizationId, userId: s }, KIND['needs-a-yes'], `${name} needs your OK in a colleague’s job`, '', `/dashboard/coworkers?needs=${encodeURIComponent(job.id)}`, now)
}

/** Something that happened outside a job: a repeating job that stopped, a page that changed. */
export async function tell(q: Query, who: { orgId: string; userId: string }, what: { title: string; body: string; link: string; bad?: boolean }, now: Date): Promise<void> {
  await note(q, who, what.bad ? KIND.failed : KIND['needs-a-yes'], what.title, what.body, what.link, now)
}

/** Someone else has to decide in this job. They have no other way to hear of it. */
async function seniorsAsked(q: Query, job: Pick<BellJob, 'id' | 'organizationId' | 'userId'>): Promise<string[]> {
  return (await q<{ id: string }>(
    `WITH RECURSIVE tree AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
     SELECT DISTINCT a."seniorUserId" AS "id" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM tree) AND a."status" = 'waiting' AND a."seniorUserId" IS NOT NULL AND a."seniorUserId" <> $3 ORDER BY 1`, job.organizationId, job.id, job.userId)).map((r) => r.id)
}

const dropOld = (q: Query, who: { orgId: string; userId: string }, link: string): Promise<unknown> => q(`DELETE FROM "Notification" WHERE "organizationId" = $1 AND "userId" = $2 AND "linkTo" = $3 AND NOT "read"`, who.orgId, who.userId, link)

/** One unread note for each link: the newest, and only what this person wants to hear. */
export async function note(q: Query, who: { orgId: string; userId: string }, kind: string, title: string, body: string, link: string, now: Date): Promise<void> {
  // The old note says something that is no longer so. It goes, also when no new one is wanted.
  await dropOld(q, who, link)
  const wants = await noticesOf(q, who.orgId, who.userId)
  if (wants === 'none' || (wants === 'needed' && kind === KIND.done)) return
  await q(
    `INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo","createdAt") VALUES ($1,$2,$3,$4::"NotificationType",$5,$6,$7,$8::timestamptz AT TIME ZONE 'UTC')`,
    randomUUID(), who.orgId, who.userId, kind, title, body, link, now.toISOString(),
  )
}

/** Something only an admin can settle. One unread note of each kind is enough. */
export async function bellAdmins(q: Query, orgId: string, title: string, text: string, now: Date): Promise<void> {
  const link = '/dashboard/coworkers?models=money'
  await q(`DELETE FROM "Notification" WHERE "organizationId" = $1 AND "linkTo" = $2 AND "title" = $3 AND NOT "read"`, orgId, link, title)
  await q(
    `INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo","createdAt")
     SELECT gen_random_uuid()::text, $1, u."id", 'ADMIN_MESSAGE'::"NotificationType", $2, $3, $4, $5::timestamptz AT TIME ZONE 'UTC' FROM "User" u WHERE u."organizationId" = $1 AND u."isActive" AND u."role"::text IN ('ADMIN','SUPER_ADMIN')`,
    orgId, title, cutText(text, 200), link, now.toISOString(),
  )
}
