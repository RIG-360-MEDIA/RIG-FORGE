import { z } from 'zod'

import { MailStarts } from '@/lib/coworkers/mail-starts'
import { refused, route } from '@/lib/coworkers/web'

/** The person decides about an email nobody opened: start the job all the same, or put it away. */
export const POST = route(async (c, body) => {
  const m = new MailStarts({ db: c.db })
  if (!body.start) return (await m.putAway(c.who, body.mailId)) ? { ok: true } : refused('not-allowed', 404)
  const r = await m.release(c.who, body.mailId)
  return r.ok ? { id: r.id } : refused(r.why)
}, z.object({ mailId: z.string().max(200), start: z.boolean() }).strict())
