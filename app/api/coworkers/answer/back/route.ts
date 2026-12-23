import { z } from 'zod'

import { takeAnswerBack } from '@/lib/coworkers/answer-back'
import { refused, route } from '@/lib/coworkers/web'

/** Takes an answer back that the coworker has not read yet. The card stands there again. */
export const POST = route(async (c, b) => {
  const r = await takeAnswerBack(c.db, c.who, b.job, b.id)
  return r.ok ? {} : refused(r.why, r.why === 'no-such-job' ? 404 : 409)
}, z.object({ job: z.string().max(200), id: z.string().max(200) }).strict())
