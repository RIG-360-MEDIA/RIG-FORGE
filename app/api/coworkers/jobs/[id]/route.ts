import { markSeen } from '@/lib/coworkers/standing-set'
import { OPEN } from '@/lib/coworkers/start'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c, _body, { id = '' }) => {
  const job = await c.desk.job(c.who, id)
  if (!job) return refused('not-found', 404)
  // The end of it was on the screen. A repeating job whose results nobody opens is paused.
  if (!(OPEN as readonly string[]).includes(job.status)) await c.db.tx((q) => markSeen(q, c.who, id, new Date()))
  return job
})
