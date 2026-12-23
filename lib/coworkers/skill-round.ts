/** What is looked at once an hour: how skills did, what could be learned, repeating jobs that need better words, habits and promises. */
import type { CoworkerDb, Query } from './db'
import { noteOwnWords } from './own-word'
import { offerHabits } from './repeat-offer'
import { learnFrom } from './skill-learn'
import { offerUnused, putAwayOld, settleUses } from './skill-settle'
import { lookOver } from './wording'

export const HOURLY_MS = 60 * 60_000
/** One part that breaks does not stop the others. */
export async function skillRound(db: CoworkerDb, now: Date, stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>, onError: (part: string, error: unknown) => void): Promise<void> {
  const parts: Array<[string, () => Promise<unknown>]> = [['skills: how they did', () => settleUses(db, now)], ['skills: worth keeping', () => learnFrom(db, now, stillHere)], ['skills: not used', () => offerUnused(db, now)], ['skills: old', () => putAwayOld(db, now)], ['repeating jobs: better words', () => lookOver(db, now, stillHere)], ['asked every week', () => offerHabits(db, now, stillHere)], ['what the person will do', () => noteOwnWords(db, now, stillHere)]]
  for (const [part, run] of parts) await run().catch((e: unknown) => onError(part, e))
}
