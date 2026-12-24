import { z } from 'zod'

import { addRule, rulesOf } from '@/lib/coworkers/rules'
import { ruleAsk } from '@/lib/coworkers/rule-ask'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => (await rulesOf(c.db, c.who)) ?? refused('not-allowed', 403))

const body = z.object({ rule: ruleAsk, check: z.object({ stepUpId: z.string().max(200), assertion: z.unknown() }).strict() }).strict()
export const POST = route(async (c, b) => {
  const r = await addRule(c.db, c.approvals, c.who, b.rule, { stepUpId: b.check.stepUpId, assertion: b.check.assertion })
  return r.ok ? { id: r.id } : refused(r.why)
}, body)
