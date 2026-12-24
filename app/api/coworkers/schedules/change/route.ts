import { z } from 'zod'

import { editSchedule, editSchema } from '@/lib/coworkers/standing-set'
import { refused, route } from '@/lib/coworkers/web'

export const POST = route(async (c, body) => {
  const r = await c.db.tx((q) => editSchedule(q, c.who, body.id, body.change, new Date()))
  return r.ok ? { when: r.when, next: r.next } : refused(r.why, r.why === 'not-found' ? 404 : 409)
}, z.object({ id: z.string().max(60), change: editSchema }).strict())
