import { z } from 'zod'

import { markAnswer, MOST_MARK_WORDS, WHYS } from '@/lib/coworkers/answer-marks'
import { refused, route } from '@/lib/coworkers/web'

/** Thumbs up or down under an answer. The coworker never sees it. */
export const POST = route(async (c, b, { id = '' }) => {
  const r = await markAnswer(c.db, c.who, id, { ...b, messageId: b.message })
  return r.ok ? {} : refused(r.why, r.why === 'no-such-job' ? 404 : 409)
}, z.object({ message: z.string().max(200), good: z.boolean().nullable(), why: z.enum(WHYS).nullable().optional(), words: z.string().max(MOST_MARK_WORDS).optional() }).strict())
