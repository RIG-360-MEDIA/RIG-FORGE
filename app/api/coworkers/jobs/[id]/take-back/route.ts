import { z } from 'zod'

import { takeBack } from '@/lib/coworkers/take-back'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Takes back a message no coworker has read yet. */
export const POST = route(async (c, b, { id = '' }) => {
  const r = await takeBack(c.db, c.who, id, b.message)
  return r.ok ? { text: r.text } : refused(r.why)
}, z.object({ message: z.string().min(1).max(200) }).strict())
