/** The bell in Forge (T32). At most one unread note for each job and person, and only as often as they chose. */
import { randomUUID } from 'node:crypto'

import type { Query } from './db'
import { namesFor } from './mates'
import { noticesOf } from './notices'
import { cutText } from './record'
import { bellWords, firstCard, standOf } from './stand'

/** A job the person just started is on their screen; one that has run a while, or started by itself, is not. */
const LONG_MS = 2 * 60_000
type What = 'done' | 'failed' | 'needs-a-yes'
/** Forge has no kind of its own for this yet, and an unknown one would not show. */
const KIND = { done: 'TASK_DONE', failed: 'TASK_OVERDUE', 'needs-a-yes': 'ADMIN_MESSAGE' } as const
interface BellJob { id: string; organizationId: string; userId: string; coworkerId: string; goal: string; scheduleId: string | null; createdAt: Date }

export async function bell(q: Query, job: BellJob, what: What, now: Date): Promise<void> {
  if (what === 'needs-a-yes') await bellSeniors(q, job, now)
  const name = (await namesFor(q, job.organizationId))(job.coworkerId)
  const mine = what === 'needs-a-yes' ? await firstCard(q, job.organizationId, job.id, job.userId) : null
  if (!job.scheduleId && now.getTime() - job.createdAt.getTime() < LONG_MS) return
  // Only someone else is asked: there is nothing for this person to do.
  if (what === 'needs-a-yes' && !mine) return
  const [end] = await q<{ status: string; answer: string | null }>(`SELECT "status","answer" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, job.organizationId, job.id)
  const words = bellWords(what === 'needs-a-yes' ? 'you' : standOf(end ?? { status: what, answer: null }, false), mine)
  await ring(q, { orgId: job.organizationId, userId: job.userId }, what, `${name} ${words}`, cutText(job.goal.replace(/\s+/g, ' '), 140), `/dashboard/coworkers?job=${encodeURIComponent(job.id)}`, now)
}

/** `job`: the one the person started. */
export async function bellSeniors(q: Query, job: Pick<BellJob, 'id' | 'organizationId' | 'userId' | 'coworkerId'>, now: Date): Promise<void> {
  const name = (await namesFor(q, job.organizationId))(job.coworkerId)
  for (const s of await seniorsAsked(q, job)) await ring(q, { orgId: job.organizationId, userId: s }, 'needs-a-yes', `${name} needs your OK in a colleague’s job`, '', `/dashboard/coworkers?needs=${encodeURIComponent(job.id)}`, now)
}

/** Something that happened outside a job: a repeating job that stopped, a page that changed. */
export async function tell(q: Query, who: { orgId: string; userId: string }, what: { title: string; body: string; link: string; bad?: boolean }, now: Date): Promise<void> {
  await ring(q, who, what.bad ? 'failed' : 'needs-a-yes', what.title, what.body, what.link, now)
}

/** Someone else has to decide in this job. They have no other way to hear of it. */
async function seniorsAsked(q: Query, job: Pick<BellJob, 'id' | 'organizationId' | 'userId'>): Promise<string[]> {
  return (await q<{ id: string }>(
    `WITH RECURSIVE tree AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
     SELECT DISTINCT a."seniorUserId" AS "id" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM tree) AND a."status" = 'waiting' AND a."seniorUserId" IS NOT NULL AND a."seniorUserId" <> $3 ORDER BY 1`, job.organizationId, job.id, job.userId)).map((r) => r.id)
}

async function ring(q: Query, who: { orgId: string; userId: string }, what: What, title: string, body: string, link: string, now: Date): Promise<void> {
  const wants = await noticesOf(q, who.orgId, who.userId)
  // The old note of this job says something that is no longer so. It goes, also when no new one is wanted.
  await q(`DELETE FROM "Notification" WHERE "organizationId" = $1 AND "userId" = $2 AND "linkTo" = $3 AND NOT "read"`, who.orgId, who.userId, link)
  if (wants === 'none' || (wants === 'needed' && what === 'done')) return
  await q(
    `INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo","createdAt") VALUES ($1,$2,$3,$4::"NotificationType",$5,$6,$7,$8::timestamptz AT TIME ZONE 'UTC')`,
    randomUUID(), who.orgId, who.userId, KIND[what], title, body, link, now.toISOString(),
  )
}
