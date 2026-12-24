import { z } from 'zod'

import { forgetLessons, LESSON_FILES, lessonsGoal, lessonsOf } from '@/lib/coworkers/memory-lessons'
import { Notes } from '@/lib/coworkers/notes'
import { refused, route } from '@/lib/coworkers/web'

/** Learning from older letters: an ordinary job with fixed words. Each lesson waits for a yes, and all of it can be forgotten at once. */
export const POST = route(async (c, b) => {
  if (b.do === 'start') { const goal = lessonsGoal(b.forTheFirm); /* Fixed words, so nothing in them counts as typed by the person. */ const r = await c.desk.start(c.who, { goal, coworkerId: 'w01', files: b.files, parts: [{ from: 0, to: goal.length, how: 'link' }] }); return r.ok ? { id: r.id } : refused(r.why) }
  if (b.do === 'list') return { lessons: await lessonsOf(c.db, c.who, b.jobId) }
  return forgetLessons(c.db, new Notes({ db: c.db }), c.who, b.jobId)
}, z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('start'), forTheFirm: z.boolean(), files: z.array(z.string().max(60)).min(1).max(LESSON_FILES) }),
  z.strictObject({ do: z.enum(['list', 'forget']), jobId: z.string().max(60) }),
]))
