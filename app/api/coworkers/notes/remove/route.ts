import { z } from 'zod'

import { Notes } from '@/lib/coworkers/notes'
import { refused, route } from '@/lib/coworkers/web'

export const POST = route(async (c, body) => ((await new Notes({ db: c.db }).remove(c.who, body.id)) ? { ok: true } : refused('not-allowed', 404)), z.object({ id: z.string().max(60) }).strict())
