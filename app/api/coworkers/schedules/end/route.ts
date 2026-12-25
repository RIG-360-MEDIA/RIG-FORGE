import { z } from 'zod'

import { endSchedule } from '@/lib/coworkers/standing-set'
import { refused, route } from '@/lib/coworkers/web'

/** The person says the goal is reached: it ends for good and stays readable. */
export const POST = route(async (c, b) => ((await c.db.tx((q) => endSchedule(q, c.who, b.id, 'goal-reached', new Date()))) ? { ok: true } : refused('not-found', 404)), z.object({ id: z.string().max(60) }).strict())
