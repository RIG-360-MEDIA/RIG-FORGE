import { z } from 'zod'

import { folderSet } from '@/lib/coworkers/folder-eyes'
import { editSchedule, editSchema } from '@/lib/coworkers/standing-set'
import { refused, route } from '@/lib/coworkers/web'

export const POST = route(async (c, body) => {
  const f = await folderSet(c, body.change, body.id)
  if (!f.ok) return refused(f.why)
  const r = await c.db.tx((q) => editSchedule(q, c.who, body.id, f.x, new Date()))
  return r.ok ? { when: r.when, next: r.next } : refused(r.why, r.why === 'not-found' ? 404 : 409)
}, z.object({ id: z.string().max(60), change: editSchema }).strict())
