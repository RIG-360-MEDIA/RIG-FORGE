import { z } from 'zod'

import { runNow } from '@/lib/coworkers/standing-set'
import { refused, route } from '@/lib/coworkers/web'

/** Runs a repeating job once, now. Its usual times stay as they are. */
export const POST = route(async (c, b) => {
  const r = await c.db.tx((q) => runNow(q, c.who, b.id, new Date(), b.first))
  return r.ok ? { id: r.id } : refused(r.why, r.why === 'not-found' ? 404 : 409)
}, z.object({ id: z.string().max(60), first: z.boolean() }).strict())
