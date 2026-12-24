import { z } from 'zod'

import { MemoryWeek } from '@/lib/coworkers/memory-week'
import { Notes } from '@/lib/coworkers/notes'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** At most three small questions a week. Looking is what makes them. */
export const GET = route(async (c) => ({ asks: await new MemoryWeek({ db: c.db, notes: new Notes({ db: c.db }) }).card(c.who) }))

export const POST = route(async (c, body) => {
  const r = await new MemoryWeek({ db: c.db, notes: new Notes({ db: c.db }) }).answer(c.who, body.id, body.answer)
  return r.ok ? { ok: true } : refused(r.why)
}, z.object({ id: z.string().max(60), answer: z.enum(['forget', 'keep', 'still-true', 'one']) }).strict())
