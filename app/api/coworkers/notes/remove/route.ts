import { z } from 'zod'

import { Notes } from '@/lib/coworkers/notes'
import { refused, route } from '@/lib/coworkers/web'

export const POST = route(async (c, body) => {
  const r = await new Notes({ db: c.db }).forget(c.who, body.id)
  return r.ok ? { ok: true } : refused(r.why, r.why === 'on-hold' ? 409 : 404)
}, z.object({ id: z.string().max(60) }).strict())
