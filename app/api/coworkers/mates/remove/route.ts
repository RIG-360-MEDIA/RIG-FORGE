import { z } from 'zod'

import { Mates } from '@/lib/coworkers/mates'
import { refused, route } from '@/lib/coworkers/web'

export const POST = route(async (c, { id }) => ((await new Mates({ db: c.db }).remove(c.who, id)) ? { ok: true } : refused('not-allowed', 404)), z.object({ id: z.string().max(60) }).strict())
