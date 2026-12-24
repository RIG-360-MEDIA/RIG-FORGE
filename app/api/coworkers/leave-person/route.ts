import { z } from 'zod'

import { HandOvers } from '@/lib/coworkers/hand-over'
import { Leavers } from '@/lib/coworkers/person-leaves'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const id = z.string().min(1).max(100)
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('look'), userId: id }).strict(),
  z.object({ what: z.literal('leave'), userId: id, seen: z.string().max(200), handTo: z.record(id, id).optional(), senior: id.nullable().optional() }).strict(),
])

/** Who works here, who has left, and how it went with what was offered to colleagues. Admins only. */
export const GET = route(async (c) => {
  const l = await new Leavers({ db: c.db }).list(c.who)
  return l ? { ...l, offers: await new HandOvers({ db: c.db }).sent(c.who) } : refused('not-allowed', 403)
})
/** `look`: what will happen, nothing is changed. `leave`: now. It can be pressed twice. */
export const POST = route(async (c, b) => {
  const leavers = new Leavers({ db: c.db })
  const r = b.what === 'look' ? await leavers.plan(c.who, b.userId) : await leavers.leave(c.who, b.userId, b)
  return r.ok ? r : refused(r.why, r.why === 'not-allowed' ? 403 : r.why === 'not-found' ? 404 : 409)
}, body)
