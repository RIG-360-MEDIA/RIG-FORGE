import { z } from 'zod'

import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const body = z
  .object({
    shown: z.array(z.object({ id: z.string().max(200), hash: z.string().max(200) }).strict()).min(1).max(100),
    check: z.object({ stepUpId: z.string().max(200), assertion: z.unknown() }).strict().optional(),
  })
  .strict()
/** Only writes the yes down. The worker carries it out. */
export const POST = route(async (c, b) => {
  const r = await c.approvals.approve(c.who.orgId, c.who.userId, b.shown, b.check && { stepUpId: b.check.stepUpId, assertion: b.check.assertion })
  return r.ok ? { approved: r.approved } : refused(r.why)
}, body)
