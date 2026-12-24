import { z } from 'zod'

import { wakeAfterAnswer } from '@/lib/coworkers/runner'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The person's answer to a coworker's question: words, or a list where several choices may be ticked. It allows nothing by itself. */
export const POST = route(async (c, b) => {
  const r = await c.approvals.answer(c.who.orgId, c.who.userId, b.id, b.answers, b.hash)
  if (!r.ok) return refused(r.why)
  await wakeAfterAnswer(c.db, c.who.orgId, b.id)
  return { answered: true }
}, z.object({ id: z.string().max(200), hash: z.string().max(200), answers: z.array(z.union([z.string().max(2000), z.array(z.string().max(500)).min(1).max(10)])).min(1).max(4) }).strict())
