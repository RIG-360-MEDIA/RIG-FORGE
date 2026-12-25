import { z } from 'zod'

import { OwnRules } from '@/lib/coworkers/own-rules'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const rule = z.object({ thing: z.string().min(1).max(40), place: z.object({ kind: z.enum(['project', 'folder']), id: z.string().min(1).max(240) }).strict().nullable() }).strict()
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('try'), rule }).strict(),
  z.object({ what: z.literal('add'), rule }).strict(),
  z.object({ what: z.literal('end'), id: z.string().min(1).max(60) }).strict(),
])

/** The person's own "ask me first" rules, what can be picked, and folders to pick from. */
export const GET = route(async (c) => new OwnRules({ db: c.db }).list(c.who))
/** `try` only looks at what the rule would have done. A rule only ever adds questions. */
export const POST = route(async (c, b) => {
  const rules = new OwnRules({ db: c.db })
  if (b.what === 'try') { const r = await rules.try(c.who, b.rule); return r.ok ? r.tried : refused(r.why) }
  const r = b.what === 'add' ? await rules.add(c.who, b.rule) : await rules.end(c.who, b.id)
  return r.ok ? r : refused(r.why)
}, body)
