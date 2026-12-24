/**
 * A repeating job that is started by something in Forge is new to everyone. For its first two weeks it only writes what
 * it would do, and because of which thing, so that the person sees whether it may be trusted. Then it does its work, and
 * still asks before it sends or changes anything.
 */
import type { Query } from './db'
import type { JobMode } from './job-mode'
import { tell } from './notify'
import { cutText } from './record'
import { plainText } from './say-when'
import { indiaDate } from './when'

export const TRY_DAYS = 14
/** Its last day of only writing, today counted. */
export const lastTryDay = (now: Date): string => indiaDate(now.getTime() + (TRY_DAYS - 1) * 86_400_000)

interface Trigger { id: string; organizationId: string; userId: string; goal: string; mode: JobMode | null; onlyIf: string | null; tryUntil: string | null }
/** One that only looks or watches writes nothing but a report anyway. */
export const canTry = (s: { onlyIf: string | null; mode: JobMode | null }): boolean => s.onlyIf !== null && (s.mode === null || s.mode === 'prepare')

/** Asked in the step that starts a run. When the two weeks are over the person hears it once: from now on it does more. */
export async function stillTrying(q: Query, s: Trigger, now: Date): Promise<boolean> {
  if (s.tryUntil === null || !canTry(s)) return false
  if (indiaDate(now.getTime()) <= s.tryUntil) return true
  await q(`UPDATE "CoworkerSchedule" SET "tryUntil" = NULL WHERE "organizationId" = $1 AND "id" = $2`, s.organizationId, s.id)
  await tell(q, { orgId: s.organizationId, userId: s.userId }, {
    title: 'A repeating job now does its work', body: `Until now "${cutText(s.goal.replace(/\s+/g, ' '), 140)}" only wrote what it would do. From today it does it, and asks you before it sends or changes anything.`, link: `/dashboard/coworkers?repeat=${encodeURIComponent(s.id)}`,
  }, now)
  return false
}

export const TRY_NOTE = `This repeating job is new. For now it only writes what it would do: nothing is done, sent or changed, and no file is made.
Look into each thing of the list above. For each one that needs work write one line: "I would ... because of [2]", with its number from the list in these brackets. A line without a number does not count. If none needs work, say so in one line.`

/** Does the report name one of the things? Without that nobody can see why it would act, so it counts as nothing. */
export const namesAThing = (answer: string, many: number): boolean => [...plainText(answer).matchAll(/\[\s*(\d{1,2})\s*\]/gu)].some((m) => Number(m[1]) >= 1 && Number(m[1]) <= many)
