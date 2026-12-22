import { z } from 'zod'

import { wakeAfterAnswer } from '@/lib/coworkers/runner'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const POST = route(async (c, b) => {
  const r = await c.approvals.reject(c.who.orgId, c.who.userId, b.id)
  if (!r.ok) return refused(r.why)
  await wakeAfterAnswer(c.db, c.who.orgId, b.id)
  return { rejected: true }
}, z.object({ id: z.string().max(200) }).strict())
