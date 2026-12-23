import { z } from 'zod'

import { wakeAfterAnswer } from '@/lib/coworkers/runner'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** `outcome`: the person did it themselves. Only offered once the engine knows that word. With words, the coworker reads why and makes a new card. The old card can never be said yes to again. */
export const POST = route(async (c, b) => {
  const r = await c.approvals.reject(c.who.orgId, c.who.userId, b.id, b.words, b.hash, b.outcome)
  if (!r.ok) return refused(r.why)
  await wakeAfterAnswer(c.db, c.who.orgId, b.id)
  return { rejected: true }
}, z.object({ id: z.string().max(200), hash: z.string().max(200), words: z.string().max(2000).optional(), outcome: z.literal('done-by-person').optional() }).strict())
