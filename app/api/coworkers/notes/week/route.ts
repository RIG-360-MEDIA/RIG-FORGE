import { z } from 'zod'

import { MemoryWeek } from '@/lib/coworkers/memory-week'
import { Notes } from '@/lib/coworkers/notes'
import { refused, route } from '@/lib/coworkers/web'

/** One of the few small questions a week about what is remembered. */
export const POST = route(async (c, b) => {
  const r = await new MemoryWeek({ db: c.db, notes: new Notes({ db: c.db }) }).answer(c.who, b.id, b.answer)
  return r.ok ? { ok: true } : refused(r.why)
}, z.strictObject({ id: z.string().max(200), answer: z.enum(['forget', 'keep', 'still-true', 'one']) }))
