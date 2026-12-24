import { z } from 'zod'

import { RigAccess } from '@/lib/coworkers/rig-access'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const id = z.string().min(1).max(100)
const body = z.discriminatedUnion('what', [z.object({ what: z.literal('give'), jobId: id, hours: z.number().int(), why: z.string().max(300) }).strict(), z.object({ what: z.literal('end'), id }).strict()])

/** What RIG may look at in this firm, and how often it did. Admins only. */
export const GET = route(async (c) => { const list = await new RigAccess({ db: c.db }).list(c.who); return list ? { list } : refused('not-allowed', 403) })
export const POST = route(async (c, b) => {
  const a = new RigAccess({ db: c.db })
  if (b.what === 'end') return (await a.end(c.who, b.id)) ? {} : refused('not-found', 404)
  const r = await a.give(c.who, b)
  return r.ok ? r : refused(r.why, r.why === 'not-allowed' ? 403 : r.why === 'not-found' ? 404 : 409)
}, body)
