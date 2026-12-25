import { z } from 'zod'

import { readWhen } from '@/lib/coworkers/again'
import { waitForReply } from '@/lib/coworkers/reply-watch'
import { WAKE_ON, wakeWhen, type WakeFault } from '@/lib/coworkers/wake-when'
import { refused, route } from '@/lib/coworkers/web'

/** Nobody waits for an email that would wake nothing. */
class TakenBack extends Error { constructor(readonly why: WakeFault) { super(why) } }

const body = z.object({
  on: z.enum(WAKE_ON), projectId: z.string().max(60).nullable().default(null),
  /** For an email: whose, and about what. */
  mail: z.object({ name: z.string().trim().min(2).max(100), address: z.string().max(254), about: z.string().trim().min(1).max(200) }).strict().nullable().default(null),
  /** For the calendar: also invitations from outside the firm. */
  outsideToo: z.boolean().default(false),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/).nullable().default(null), then: z.string().trim().min(3).max(2000),
}).strict().refine((b) => (b.on === 'mail') === (b.mail !== null), 'an email needs its sender, the others have none')

/** "Go on with this when a file, an answer or an email comes." `then` is what the person wants done with it. */
export const POST = route(async (c, b, { id = '' }) => {
  const now = new Date()
  try {
    const r = await c.db.tx(async (q) => {
      let waitId: string | null = null
      if (b.mail) {
        // The person fills in a form, so the form is the sentence in their own words.
        const quote = `Tell me when ${b.mail.name} answers about ${b.mail.about}.`
        const w = await waitForReply(q, c.who, { ...b.mail, quote, until: b.until ? readWhen(b.until, now) : null, jobId: id }, [quote], now)
        if (!w.ok) return w
        waitId = w.id
      }
      const made = await wakeWhen(q, c.who, id, { on: b.on, projectId: b.projectId, waitId, until: b.until, why: b.then, byPerson: true, outsideToo: b.outsideToo }, now)
      if (!made.ok) throw new TakenBack(made.why)
      return made
    })
    return r.ok ? r : refused(r.why)
  } catch (e) {
    if (e instanceof TakenBack) return refused(e.why, e.why === 'no-such-job' ? 404 : 409)
    throw e
  }
}, body)
