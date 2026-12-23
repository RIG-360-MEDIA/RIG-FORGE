import { z } from 'zod'

import { chooseComputer, jobComputers } from '@/lib/coworkers/computers'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Which computers this job could work on, which one it does, and how far long work there is ("42 of 100"). */
export const GET = route(async (c, _body, { id = '' }) => (await c.db.tx((q) => jobComputers(q, c.who, id, Date.now()))) ?? refused('not-found', 404))

/** The person chooses. Not while a card for the other computer waits for their yes. */
export const POST = route(async (c, b, { id = '' }) => {
  const r = await c.db.tx((q) => chooseComputer(q, { ...c.who, jobId: id }, b, new Date()))
  return r.ok ? { name: r.name } : refused(r.why, r.why === 'a-yes-is-still-open' ? 409 : 404)
}, z.strictObject({ name: z.string().min(1).max(60) }))
