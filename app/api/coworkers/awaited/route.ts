import { z } from 'zod'

import { writeNudge } from '@/lib/coworkers/nudge'
import { awaited, restsBecause, stopWaiting } from '@/lib/coworkers/reply-watch'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({ answers: await c.db.tx((q) => awaited(q, c.who, new Date())), why: await c.db.tx((q) => restsBecause(q, c.who)) }))

const id = z.string().min(1).max(60)
/** `nudge`: a coworker writes a reminder as a draft. It gives the id of the job. */
export const POST = route(async (c, b) => {
  if ('stop' in b) return (await c.db.tx((q) => stopWaiting(q, c.who, b.stop))) ? { ok: true } : refused('not-allowed', 404)
  const r = await c.db.tx((q) => writeNudge(q, c.who, b.nudge, new Date()))
  return r.ok ? { id: r.id, again: r.again } : refused(r.why, r.why === 'not-found' ? 404 : 409)
}, z.union([z.object({ stop: id }).strict(), z.object({ nudge: id }).strict()]))
