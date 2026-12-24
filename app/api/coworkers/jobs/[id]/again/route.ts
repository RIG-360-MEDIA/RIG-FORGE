import { z } from 'zod'

import { tryAgain } from '@/lib/coworkers/again'
import { MAX_PER_MESSAGE } from '@/lib/coworkers/files'
import { repeatForm, repeatJob, type RepeatResult } from '@/lib/coworkers/repeat-job'
import { mayOfferRepeat } from '@/lib/coworkers/repeat-offer'
import { errorResponse } from '@/lib/api-helpers'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Taken back as a whole when it says no: a file must not stay bound to a job that never began. */
class SaidNo extends Error { constructor(readonly r: Extract<RepeatResult, { ok: false }>) { super(r.why) } }

/** For a finished job: may the page ask "again by itself?", and with `?form=1` the values that belonged to that one time. */
export const GET = route(async (c, _body, { id = '' }, request) => c.db.tx(async (q) => {
  if (request.nextUrl.searchParams.get('form') === '1') return (await repeatForm(q, c.who, id)) ?? refused('not-found', 404)
  return { byItself: await mayOfferRepeat(q, c.who, id, new Date()) }
}))

const again = z.discriminatedUnion('what', [
  z.object({ what: z.literal('try') }).strict(),
  z.object({
    what: z.literal('repeat'), projectId: z.string().max(60).nullable(), files: z.array(z.string().max(60)).max(MAX_PER_MESSAGE),
    values: z.array(z.object({ was: z.string().min(1).max(500), now: z.string().max(500) }).strict()).max(60),
  }).strict(),
])
/** `try`: a job that failed goes on. `repeat`: a finished job done again with new values. */
export const POST = route(async (c, b, { id = '' }) => {
  if (b.what === 'try') { const r = await tryAgain(c.db, c.who, id); return r === 'started' ? { ok: true } : refused(r, r === 'not-found' ? 404 : 409) }
  try {
    return await c.db.tx(async (q) => {
      const r = await repeatJob(q, c.who, id, b, new Date())
      if (!r.ok) throw new SaidNo(r)
      return { id: r.id }
    })
  } catch (e) {
    if (!(e instanceof SaidNo)) throw e
    // The words that are missing or left over are the person's own, and the page marks them.
    return e.r.which ? errorResponse(`${e.r.why}: ${e.r.which.join(' · ')}`, 409) : refused(e.r.why, e.r.why === 'not-found' ? 404 : 409)
  }
}, again)
