import { z } from 'zod'

import { Notes } from '@/lib/coworkers/notes'
import { refused, route } from '@/lib/coworkers/web'

export const POST = route(async (c, body) => {
  const r = await new Notes({ db: c.db }).answer(c.who, body.id, body.yes, body.seen)
  return r.ok ? { ok: true } : refused(r.why === 'not-found' ? 'content-changed' : r.why)
}, z.object({ id: z.string().max(60), yes: z.boolean(), seen: z.string().max(4000) }).strict())
