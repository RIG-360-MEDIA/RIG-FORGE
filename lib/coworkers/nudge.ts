/**
 * "Write a reminder" on an answer that did not come in time. It starts one job that finds the email and writes the reminder
 * as a draft in the same talk. Nothing is sent: that stays a step of its own with the person's yes.
 */
import type { Query } from './db'
import type { Person } from './passkeys'
import { startJob, type StartFailure } from './start'
import { nameJob } from './title'
import { dayInWords, INDIA, inZone } from './zones'

/** The coworker for email and calendar. */
const WRITER = 'w08'
export type NudgeFault = 'not-found' | 'not-late' | StartFailure
export type Nudge = { ok: true; id: string; /** It was asked for before. */ again: boolean } | { ok: false; why: NudgeFault }
/** What the job is told beside the person's words. The address is ours, so it does not count as typed by the person. */
export interface NudgeTold { kind: 'nudge'; address: string }

interface Late { name: string; address: string; about: string; until: Date | null; state: string; lateAt: Date | null; nudgeJobId: string | null }

/** The name and the subject are the person's own words: they were held against their sentence when the wait began. */
const goalOf = (w: Late): string => `Write a short, friendly reminder to ${w.name} about: ${w.about}.${w.until ? ` I wanted the answer by ${dayInWords(inZone(w.until.getTime(), INDIA).date)} and it did not come.` : ''}
Find my last email to them about this. Write the reminder as a draft that answers in the same talk, in the language of that talk. Say what was asked and when. Do not send it.`

export async function writeNudge(q: Query, who: Person, id: string, now: Date): Promise<Nudge> {
  // Locked, so that two presses at once cannot start two jobs.
  const [w] = await q<Late>(`SELECT "name","address","about","until","state","lateAt","nudgeJobId" FROM "CoworkerReplyWait" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 FOR UPDATE`, id, who.orgId, who.userId)
  if (!w || w.state === 'stopped') return { ok: false, why: 'not-found' }
  if (w.state === 'came' || w.lateAt === null) return { ok: false, why: 'not-late' }
  // One that broke or was stopped may be asked for again.
  const [had] = w.nudgeJobId ? await q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "status" NOT IN ('failed','stopped')`, who.orgId, who.userId, w.nudgeJobId) : []
  if (had) return { ok: true, id: had.id, again: true }
  const r = await startJob(q, who, { goal: goalOf(w), coworkerId: WRITER, notTyped: { label: 2, fromOutside: false } }, now)
  if (!r.ok) return r
  const told: NudgeTold = { kind: 'nudge', address: w.address }
  await q(`UPDATE "CoworkerJob" SET "standing" = $3::jsonb WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, r.id, JSON.stringify(told))
  await nameJob(q, who.orgId, r.id, `Reminder to ${w.name}: ${w.about}`)
  await q(`UPDATE "CoworkerReplyWait" SET "nudgeJobId" = $4 WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3`, id, who.orgId, who.userId, r.id)
  return { ok: true, id: r.id, again: false }
}
