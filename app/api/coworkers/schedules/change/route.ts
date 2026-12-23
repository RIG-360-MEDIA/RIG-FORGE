import { z } from 'zod'

import { editSchedule, editSchema } from '@/lib/coworkers/schedule-edit'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Change the words, the time or who does it. Only the owner's own. */
export const POST = route(async (c, body) => {
  const r = await c.db.tx((q) => editSchedule(q, c.who, body.id, body.change, new Date()))
  return r.ok ? { when: r.when } : refused(r.why)
}, z.object({ id: z.string().max(60), change: editSchema }).strict())
