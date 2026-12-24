import { z } from 'zod'

import { forgetLessons, LESSON_FILES, lessonJobs, lessonsJob } from '@/lib/coworkers/memory-lessons'
import { Notes } from '@/lib/coworkers/notes'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({ jobs: await lessonJobs(c.db, c.who), most: LESSON_FILES }))

const learn = z.object({ what: z.literal('learn'), files: z.array(z.string().max(60)).min(1).max(LESSON_FILES), forTheFirm: z.boolean() }).strict()
const forget = z.object({ what: z.literal('forget'), jobId: z.string().max(60) }).strict()
export const POST = route(async (c, body) => {
  if (body.what === 'forget') return forgetLessons(c.db, new Notes({ db: c.db }), c.who, body.jobId)
  const r = await c.desk.start(c.who, lessonsJob(body.forTheFirm, body.files))
  return r.ok ? { id: r.id } : refused(r.why)
}, z.discriminatedUnion('what', [learn, forget]))
