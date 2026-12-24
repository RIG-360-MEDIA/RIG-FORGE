import { z } from 'zod'

import { dropLimit } from '@/lib/coworkers/chat'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The person takes one of their limits back. The coworkers are told in the talk. */
export const POST = route(async (c, b, { id = '' }) => {
  const r = await dropLimit(c.db, c.who, id, b.limit)
  return r.ok ? { dropped: true } : refused(r.why)
}, z.object({ limit: z.string().min(1).max(200) }).strict())
