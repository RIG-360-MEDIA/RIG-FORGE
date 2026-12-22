import { z } from 'zod'

import { Notes } from '@/lib/coworkers/notes'
import { route } from '@/lib/coworkers/web'

export const POST = route(async (c, body) => { await new Notes({ db: c.db }).setMemory(c.who, body.on); return { ok: true } }, z.object({ on: z.boolean() }).strict())
