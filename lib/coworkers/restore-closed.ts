/**
 * After an older copy was put back: what somebody closed, stopped or made smaller since the copy is open and wide in it
 * again, and nobody can say which of them it was. So every way in is shut and all work that begins by itself waits, until the
 * person it belongs to says go. Each person hears it once, with everything of theirs in one note.
 */
import { randomUUID } from 'node:crypto'

import { NO_KEY } from './calls'
import type { Query } from './db'
import { nextWithin } from './standing'
import { hasBell } from './take-away'
import { anyRuleSchema, lookSchema, nextLook } from './when'

const PARTS = {
  repeats: 'Your repeating jobs and what you have watched are paused. Look at each one, and turn on what you still want.',
  mails: 'No email starts a job now. Look at those rules, and turn on what you still want.',
  callers: 'Other programs cannot call your addresses now. Make a new key for each one you still need, then switch it on.',
  sites: 'The websites your coworkers were signed in to are signed out. Sign in there again.',
  rules: 'Your own rules about when to ask you may be older than what you set last. Look at them once.',
} as const
type Part = keyof typeof PARTS

export const ring = (q: Query, org: string, userId: string, title: string, body: string, now: Date): Promise<unknown> =>
  q(`INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo","createdAt") VALUES ($1,$2,$3,'ADMIN_MESSAGE'::"NotificationType",$4,$5,'/dashboard/coworkers',$6::timestamptz AT TIME ZONE 'UTC')`, randomUUID(), org, userId, title, body, now.toISOString())

/** Turns between the copy and now were taken already, or are over. One that has none left ends; the others wait for their person. */
async function pauseRepeats(q: Query, org: string, now: Date): Promise<string[]> {
  const rows = await q<{ id: string; userId: string; rule: unknown; endsOn: string | null }>(`SELECT "id","userId","rule","endsOn" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "status" = 'on' FOR UPDATE`, org)
  const paused: string[] = []
  for (const s of rows) {
    const [rule, look] = [anyRuleSchema.safeParse(s.rule), lookSchema.safeParse(s.rule)]
    const next = rule.success ? nextWithin(rule.data, s.endsOn, now) : look.success ? nextLook(look.data, now) : null
    await q(`UPDATE "CoworkerSchedule" SET "nextAt" = NULL, "dueAt" = NULL, "retries" = 0, "status" = $3, "statusReason" = 'restored' WHERE "organizationId" = $1 AND "id" = $2`, org, s.id, next ? 'paused' : 'ended')
    if (next) paused.push(s.userId)
  }
  return paused
}

/** Part of the one step in which a firm is put right, so nobody is told twice. */
export async function shutAgain(q: Query, org: string, now: Date): Promise<void> {
  const at = now.toISOString()
  const people = async (sql: string, ...more: unknown[]): Promise<string[]> => (await q<{ userId: string }>(sql, org, ...more)).map((r) => r.userId)
  const of: Record<Part, string[]> = {
    repeats: await pauseRepeats(q, org, now),
    // Emails from before today start nothing, also after the person has turned it on.
    mails: await people(`UPDATE "CoworkerMailStart" SET "status" = 'paused', "statusReason" = 'restored' WHERE "organizationId" = $1 AND "status" = 'on' RETURNING "userId"`),
    // The key in the copy may be the one that was changed because somebody else had it.
    callers: await people(`UPDATE "CoworkerCaller" SET "status" = CASE WHEN "status" = 'on' THEN 'paused' ELSE "status" END, "secret" = $2, "changedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "status" <> 'ended' RETURNING "userId"`, NO_KEY, at),
    sites: await people(`DELETE FROM "CoworkerSiteSignIn" WHERE "organizationId" = $1 RETURNING "userId"`),
    rules: await people(`SELECT DISTINCT "userId" FROM "CoworkerOwnRule" WHERE "organizationId" = $1 AND "endedAt" IS NULL`),
  }
  await q(`UPDATE "CoworkerMailStart" SET "since" = GREATEST("since", $2::timestamptz) WHERE "organizationId" = $1`, org, at)
  // The admins hear of these with the rest, in the note about the copy.
  await q(`UPDATE "CoworkerPlugin" SET "status" = CASE WHEN "status" = 'on' THEN 'off' ELSE "status" END, "statusReason" = CASE WHEN "status" = 'on' THEN 'restored' ELSE "statusReason" END, "onWhenGood" = false, "changedAt" = $2::timestamptz WHERE "organizationId" = $1 AND ("status" = 'on' OR "onWhenGood")`, org, at)
  if (!(await hasBell(q))) return
  const parts = Object.keys(PARTS) as Part[]
  for (const u of [...new Set(parts.flatMap((p) => of[p]))].sort()) {
    const mine = parts.filter((p) => of[p].includes(u))
    await ring(q, org, u, mine.every((p) => p === 'rules') ? 'Your own rules may be older' : 'Some of your work is paused', `An older copy of Forge was put back, and what you changed after it is not there any more. ${mine.map((p) => PARTS[p]).join(' ')}`, now)
  }
}
