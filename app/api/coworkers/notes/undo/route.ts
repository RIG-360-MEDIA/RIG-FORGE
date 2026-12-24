import { z } from 'zod'

import { Notes } from '@/lib/coworkers/notes'
import { refused, route } from '@/lib/coworkers/web'

export const POST = route(async (c, body) => {
  const r = await new Notes({ db: c.db }).takeBack(c.who, body.id)
  return r.ok ? { ok: true } : refused(r.why)
}, z.object({ id: z.string().max(60) }).strict())
