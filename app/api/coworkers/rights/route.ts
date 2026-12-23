import { z } from 'zod'

import { Rights } from '@/lib/coworkers/rights'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const id = z.string().min(1).max(100)
const ask = z.object({
  for: z.discriminatedUnion('kind', [z.object({ kind: z.literal('everyone') }).strict(), z.object({ kind: z.enum(['role', 'custom-role', 'person']), id }).strict()]),
  what: id, except: z.array(id).max(100).optional(),
}).strict()
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('try'), right: ask }).strict(),
  z.object({ what: z.literal('close'), right: ask }).strict(),
  z.object({ what: z.literal('open'), id }).strict(),
])

/** What an admin has closed for whom, and all that can be picked. */
export const GET = route(async (c) => (await new Rights({ db: c.db }).list(c.who)) ?? refused('not-allowed', 403))
/** `try`: whom it would touch, nothing is stored. `close`: from now on they cannot use it. `open`: they can again. */
export const POST = route(async (c, b) => {
  const rights = new Rights({ db: c.db })
  const r = b.what === 'try' ? await rights.try(c.who, b.right) : b.what === 'close' ? await rights.add(c.who, b.right) : await rights.end(c.who, b.id)
  return r.ok ? r : refused(r.why, r.why === 'not-allowed' ? 403 : r.why === 'not-found' ? 404 : 409)
}, body)
