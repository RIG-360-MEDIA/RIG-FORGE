import { z } from 'zod'

import { isAdmin } from '@/lib/coworkers/staff'
import { switchesFor, targetsFor, turnOff, turnOn } from '@/lib/coworkers/switches'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** What is stopped, for everyone, but a colleague's stop only for admins. What could be stopped, for admins only. */
export const GET = route(async (c) => c.db.tx(async (q) => ({ off: await switchesFor(q, c.who), targets: (await isAdmin(q, c.who)) ? await targetsFor(q, c.who.orgId) : null })))

const scope = z.enum(['all', 'coworker', 'tool', 'person'])
const target = z.string().min(1).max(100)
const body = z.discriminatedUnion('on', [
  z.object({ on: z.literal(false), scope, target }).strict(),
  z.object({ on: z.literal(true), scope, target, hash: z.string().max(200), check: z.object({ stepUpId: z.string().max(200), assertion: z.unknown() }).strict() }).strict(),
])
/** Stopping is one tap for an admin. Letting them work again needs the admin's device check for exactly this switch. */
export const POST = route(async (c, b) => {
  const r = b.on ? await turnOn(c.db, c.approvals, c.who, { scope: b.scope, target: b.target, hash: b.hash, check: { stepUpId: b.check.stepUpId, assertion: b.check.assertion } }) : await turnOff(c.db, c.who, b.scope, b.target)
  return r.ok ? { stopped: r.stopped } : refused(r.why, r.why === 'not-allowed' ? 403 : 409)
}, body)
