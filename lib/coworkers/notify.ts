/** The bell in Forge (T32). Only to the job's own person, and at most one unread note for each job. */
import { randomUUID } from 'node:crypto'

import type { Query } from './db'
import { cutText } from './record'
import { namesFor } from './mates'
import type { Person } from './passkeys'

/** A job the person just started is on their screen; one that has run a while, or started by itself, is not. */
const LONG_MS = 2 * 60_000
const TITLE = { done: 'finished', failed: 'could not finish', 'needs-a-yes': 'needs your OK' } as const
/** Forge has no kind of its own for this yet, and an unknown one would not show. */
const KIND = { done: 'TASK_DONE', failed: 'TASK_OVERDUE', 'needs-a-yes': 'ADMIN_MESSAGE' } as const

export async function bell(q: Query, job: { id: string; organizationId: string; userId: string; coworkerId: string; goal: string; scheduleId: string | null; mailStartId?: string | null; createdAt: Date }, what: keyof typeof TITLE, now: Date): Promise<void> {
  if (!job.scheduleId && !job.mailStartId && now.getTime() - job.createdAt.getTime() < LONG_MS) return
  const link = `/dashboard/coworkers?job=${encodeURIComponent(job.id)}`
  await q(`DELETE FROM "Notification" WHERE "organizationId" = $1 AND "userId" = $2 AND "linkTo" = $3 AND NOT "read"`, job.organizationId, job.userId, link)
  await q(
    `INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo","createdAt") VALUES ($1,$2,$3,$4::"NotificationType",$5,$6,$7,$8::timestamptz AT TIME ZONE 'UTC')`,
    randomUUID(), job.organizationId, job.userId, KIND[what], `${(await namesFor(q, job.organizationId))(job.coworkerId)} ${TITLE[what]}`, cutText(job.goal.replace(/\s+/g, ' '), 140), link, now.toISOString(),
  )
}

/** A line that belongs to no job, such as an email that is held. At most one unread line for each link. */
export async function tell(q: Query, who: Person, line: { title: string; body: string; link: string }, now: Date): Promise<void> {
  await q(`DELETE FROM "Notification" WHERE "organizationId" = $1 AND "userId" = $2 AND "linkTo" = $3 AND NOT "read"`, who.orgId, who.userId, line.link)
  await q(
    `INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo","createdAt") VALUES ($1,$2,$3,'ADMIN_MESSAGE'::"NotificationType",$4,$5,$6,$7::timestamptz AT TIME ZONE 'UTC')`,
    randomUUID(), who.orgId, who.userId, cutText(line.title, 120), cutText(line.body, 300), line.link, now.toISOString(),
  )
}
