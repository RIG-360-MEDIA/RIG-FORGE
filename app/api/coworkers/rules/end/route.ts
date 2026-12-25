import { z } from 'zod'

import { endRule } from '@/lib/coworkers/rules'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const body = z.object({ id: z.string().max(100), hash: z.string().max(200), check: z.object({ stepUpId: z.string().max(200), assertion: z.unknown() }).strict().optional() }).strict()
export const POST = route(async (c, b) => {
  const r = await endRule(c.db, c.approvals, c.who, b.id, b.hash, b.check && { stepUpId: b.check.stepUpId, assertion: b.check.assertion })
  return r.ok ? {} : refused(r.why)
}, body)
