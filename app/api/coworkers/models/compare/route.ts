import { z } from 'zod'

import { Compares } from '@/lib/coworkers/compare'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const id = z.string().min(1).max(100)
const body = z.discriminatedUnion('what', [
  z.object({ what: z.literal('ask'), question: z.string().max(8000), left: id, right: id }).strict(),
  z.object({ what: z.literal('pick'), id, pick: z.enum(['left', 'right', 'same']) }).strict(),
  z.object({ what: z.literal('stop'), id }).strict(),
])

/** `id`: one of the person's own. Without it: their last ones, and for an admin how often each model won. */
export const GET = route(async (c, _body, _params, request) => {
  const compares = new Compares({ db: c.db })
  const one = request.nextUrl.searchParams.get('id')
  if (one !== null) return (await compares.view(c.who, one.slice(0, 100))) ?? refused('not-found', 404)
  return { mine: await compares.list(c.who), counts: await compares.counts(c.who) }
})
export const POST = route(async (c, b) => {
  const compares = new Compares({ db: c.db })
  if (b.what === 'stop') return (await compares.stop(c.who, b.id)) ? { ok: true } : refused('not-found', 404)
  const r = b.what === 'ask' ? await compares.ask(c.who, b) : await compares.pick(c.who, b.id, b.pick)
  return r.ok ? r : refused(r.why, r.why === 'not-found' ? 404 : 409)
}, body)
