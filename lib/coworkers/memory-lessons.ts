/**
 * Learning from the firm's older letters and offers (C7, SP5). It is an ordinary job with fixed words: the person picks
 * the files, the coworker reads them and suggests lessons. Text from files is never the person's own word, so each lesson
 * waits for a yes, however it is written. Everything one such job left behind can be forgotten with one press.
 */
import type { CoworkerDb } from './db'
import { MINE, type NoteDb, type Notes } from './notes'
import type { Person } from './passkeys'

export const MOST_LESSONS = 8
export const LESSON_FILES = 10

/** The words of the job. The files go with it as usual: `startJob(q, who, { goal: lessonsGoal(true), files, … })`. */
export const lessonsGoal = (forTheFirm: boolean): string => `Read the files I give you with this. They are older letters and offers of ours.
Find out how we write and what we always do: how we begin and end, our tone, what every offer says or leaves out, questions that come often.
Write down at most ${MOST_LESSONS} lessons, one short sentence each, only what you found in two or more of the files. ${forTheFirm ? 'Suggest each one for company knowledge, with the names of the files as its source.' : 'Save each one in memory as about me.'}
Leave out names, phone numbers, prices and dates of clients. Change and send nothing. Then tell me the lessons in a short list.`

export interface Lesson { id: string; scope: NoteDb['scope']; topic: string; text: string; source: string | null; status: 'kept' | 'proposed' }

const FROM_JOB = `n."jobId" = $3 AND n."kind" = 'fact' AND n."writtenBy" = 'coworker' AND (n."status" IN ('kept','proposed') OR n."endedBy" IS NOT NULL)`

/** What one job left behind that this person can see. */
export function lessonsOf(db: CoworkerDb, who: Person, jobId: string): Promise<Lesson[]> {
  return db.tx((q) => q<Lesson>(`SELECT n."id", n."scope", n."topic", n."text", n."source", CASE WHEN n."status" = 'proposed' THEN 'proposed' ELSE 'kept' END AS status FROM "CoworkerNote" n WHERE ${MINE} AND ${FROM_JOB} ORDER BY n."createdAt", n."id" LIMIT 100`, who.orgId, who.userId, jobId))
}

/** Forgets all of it, waiting or accepted. `left`: those only an admin or the lead of the project can take away. */
export async function forgetLessons(db: CoworkerDb, notes: Notes, who: Person, jobId: string): Promise<{ forgotten: number; left: number }> {
  const all = await lessonsOf(db, who, jobId)
  let forgotten = 0
  for (const n of all) if (await notes.remove(who, n.id)) forgotten++
  return { forgotten, left: all.length - forgotten }
}
