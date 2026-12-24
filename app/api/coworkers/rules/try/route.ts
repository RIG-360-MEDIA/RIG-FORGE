import { ruleAsk } from '@/lib/coworkers/rule-ask'
import { tryRule } from '@/lib/coworkers/rules'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Reads only: what this rule would have done with the last actions. Nothing is kept. */
export const POST = route(async (c, rule) => {
  const r = await tryRule(c.db, c.who, rule)
  return r.ok ? r.tried : refused(r.why)
}, ruleAsk)
