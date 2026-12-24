/** The bell in Forge (T32). Only to the job's own person, and at most one unread note for each job. */
import { randomUUID } from 'node:crypto'

import type { Query } from './db'
import { cutText } from './record'
import { namesFor } from './mates'
import { nothingNew } from './standing'

/** A job the person just started is on their screen; one that has run a while, or started by itself, is not. */
const LONG_MS = 2 * 60_000
const TITLE = { done: 'finished', failed: 'could not finish', 'needs-a-yes': 'needs your OK', 'stands-still': 'cannot go on without you' } as const
/** Forge has no kind of its own for this yet, and an unknown one would not show. */
const KIND = { done: 'TASK_DONE', failed: 'TASK_OVERDUE', 'needs-a-yes': 'ADMIN_MESSAGE', 'stands-still': 'ADMIN_MESSAGE' } as const

export async function bell(q: Query, job: { id: string; organizationId: string; userId: string; coworkerId: string; goal: string; scheduleId: string | null; mailStartId?: string | null; createdAt: Date }, what: keyof typeof TITLE, now: Date, first = ''): Promise<void> {
  if (!job.scheduleId && !job.mailStartId && now.getTime() - job.createdAt.getTime() < LONG_MS) return
  // `first`: it did not work before and does now. Who heard the one hears the other, also when nothing is new.
  if (what === 'done' && first === '' && job.scheduleId && (await nothingNew(q, job.organizationId, job.id))) return
  // Forge started it for itself. If it found something, a card is there.
  // For a card of a work board the board tells it; only a yes is still asked for by the job itself.
  if ((await q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND ("standing"->>'kind' IN ('wording','book') OR ("standing"->>'kind' = 'board' AND $3 <> 'needs-a-yes'))`, job.organizationId, job.id, what)).length > 0) return
  const link = `/dashboard/coworkers?job=${encodeURIComponent(job.id)}`
  await note(q, { orgId: job.organizationId, userId: job.userId }, KIND[what], `${(await namesFor(q, job.organizationId))(job.coworkerId)} ${TITLE[what]}`, first + cutText(job.goal.replace(/\s+/g, ' '), 140), link, now)
}

/** Something that happened outside a job: a repeating job that stopped, a page that changed. */
export async function tell(q: Query, who: { orgId: string; userId: string }, what: { title: string; body: string; link: string; bad?: boolean }, now: Date): Promise<void> {
  await note(q, who, what.bad ? KIND.failed : KIND['needs-a-yes'], what.title, what.body, what.link, now)
}

/** One unread note for each link: the newest. */
export async function note(q: Query, who: { orgId: string; userId: string }, kind: string, title: string, body: string, link: string, now: Date): Promise<void> {
  await q(`DELETE FROM "Notification" WHERE "organizationId" = $1 AND "userId" = $2 AND "linkTo" = $3 AND NOT "read"`, who.orgId, who.userId, link)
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
