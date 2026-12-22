import { z } from 'zod'

import { Schedules } from '@/lib/coworkers/schedules'
import { refused, route } from '@/lib/coworkers/web'

export const POST = route(async (c, body) => ((await new Schedules({ db: c.db }).turn(c.who, body.id, body.on)) ? { ok: true } : refused('never-comes')), z.object({ id: z.string().max(60), on: z.boolean() }).strict())
