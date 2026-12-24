/**
 * Learning from the firm's older letters and offers (C7, SP5). It is an ordinary job with fixed words: the person picks
 * the files, the coworker reads them and suggests lessons. Text from files is never the person's own word, so each lesson
 * waits for a yes, however it is written. Everything one such job left behind can be forgotten with one press.
 */
import type { CoworkerDb } from './db'
import { MINE, type NoteDb, type Notes } from './notes'
import { FINISHED } from './wake'
import type { Person } from './passkeys'
import type { StartInput } from './start'

export const MOST_LESSONS = 8
export const LESSON_FILES = 10

/** The words of the job. */
export const lessonsGoal = (forTheFirm: boolean): string => `Read the files I give you with this. They are older letters and offers of ours.
Find out how we write and what we always do: how we begin and end, our tone, what every offer says or leaves out, questions that come often.
Write down at most ${MOST_LESSONS} lessons, one short sentence each, only what you found in two or more of the files. ${forTheFirm ? 'Suggest each one for company knowledge, with the names of the files as its source.' : 'Save each one in memory as about me.'}
Leave out names, phone numbers, prices and dates of clients. Change and send nothing. Then tell me the lessons in a short list.`

/** The coworker for documents reads them. Forge wrote the words of this job, not the person. */
export const lessonsJob = (forTheFirm: boolean, files: string[]): Pick<StartInput, 'goal' | 'coworkerId' | 'files' | 'notTyped'> => ({ goal: lessonsGoal(forTheFirm), coworkerId: 'w05', files, notTyped: { label: 2, fromOutside: false } })

export interface Lesson { id: string; scope: NoteDb['scope']; topic: string; text: string; source: string | null; status: 'kept' | 'proposed' }

const FROM_JOB = `n."jobId" = $3 AND n."kind" = 'fact' AND n."writtenBy" = 'coworker' AND (n."status" IN ('kept','proposed') OR n."endedBy" IS NOT NULL)`

/** What one job left behind that this person can see. */
export function lessonsOf(db: CoworkerDb, who: Person, jobId: string): Promise<Lesson[]> {
  return db.tx((q) => q<Lesson>(`SELECT n."id", n."scope", n."topic", n."text", n."source", CASE WHEN n."status" = 'proposed' THEN 'proposed' ELSE 'kept' END AS status FROM "CoworkerNote" n WHERE ${MINE} AND ${FROM_JOB} ORDER BY n."createdAt", n."id" LIMIT 100`, who.orgId, who.userId, jobId))
}

export interface LessonsJob { jobId: string; at: Date; status: string; lessons: Lesson[] }
const MOST_SHOWN = 3
/** The last such jobs of this person that still run or left something behind. */
export async function lessonJobs(db: CoworkerDb, who: Person): Promise<LessonsJob[]> {
  const jobs = await db.tx((q) => q<Omit<LessonsJob, 'lessons'>>(`SELECT "id" AS "jobId", "createdAt" AS "at", "status" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "userId" = $2 AND "parentJobId" IS NULL AND "goal" = ANY($3::text[]) ORDER BY "createdAt" DESC, "id" LIMIT 20`, who.orgId, who.userId, [lessonsGoal(true), lessonsGoal(false)]))
  const out: LessonsJob[] = []
  for (const j of jobs) { if (out.length < MOST_SHOWN) out.push({ ...j, lessons: await lessonsOf(db, who, j.jobId) }) }
  return out.filter((j) => j.lessons.length > 0 || !FINISHED.includes(j.status))
}

/** Forgets all of it, waiting or accepted. `left`: those only an admin or the lead of the project can take away, or that an admin keeps on purpose (`held`). */
export async function forgetLessons(db: CoworkerDb, notes: Notes, who: Person, jobId: string): Promise<{ forgotten: number; left: number; held: number }> {
  const all = await lessonsOf(db, who, jobId)
  let [forgotten, held] = [0, 0]
  for (const n of all) {
    const r = await notes.forget(who, n.id)
    if (r.ok) forgotten++
    else if (r.why === 'on-hold') held++
  }
  return { forgotten, left: all.length - forgotten, held }
}
