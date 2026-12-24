import { z } from 'zod'

import { HandOvers } from '@/lib/coworkers/hand-over'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Repeating jobs of someone who left, offered to this person. */
export const GET = route(async (c) => ({ offers: await new HandOvers({ db: c.db }).forMe(c.who) }))
/** From a yes on it is this person's own job, with their own rights. */
export const POST = route(async (c, b) => {
  const h = new HandOvers({ db: c.db })
  const r = b.take ? await h.accept(c.who, b.id) : await h.refuse(c.who, b.id)
  return r.ok ? r : refused(r.why, r.why === 'not-found' ? 404 : 409)
}, z.object({ id: z.string().min(1).max(100), take: z.boolean() }).strict())
