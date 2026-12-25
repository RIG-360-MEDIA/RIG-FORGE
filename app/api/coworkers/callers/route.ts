import { z } from 'zod'

import { Callers } from '@/lib/coworkers/callers'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const id = z.string().min(1).max(100)
const body = z.discriminatedUnion('what', [
  z.object({
    what: z.literal('add'),
    caller: z.object({
      name: z.string().min(1).max(60), goal: z.string().min(1).max(8000), coworkerId: id, modelId: id.nullable().optional(), projectId: id.nullable(), thing: z.string().max(200).nullable(), askMe: z.boolean(),
      fits: z.array(z.object({ field: z.string().min(1).max(200), is: z.enum(['same', 'not', 'has']), value: z.string().min(1).max(200) }).strict()).max(5),
    }).strict(),
  }).strict(),
  z.object({ what: z.enum(['accept', 'pause', 'resume', 'end', 'new-key', 'start', 'drop']), id }).strict(),
])

/** The addresses other programs can call. With `?id=`: what came in there lately. */
export const GET = route(async (c, _body, _params, request) => {
  const callers = new Callers({ db: c.db })
  const one = request.nextUrl.searchParams.get('id')
  if (one === null) return callers.list(c.who)
  const calls = await callers.calls(c.who, one)
  return calls ? { calls } : refused('not-found', 404)
})
/** `add` and `new-key` show the key once. `start` and `drop` answer one call that waits for the person. */
export const POST = route(async (c, b) => {
  const callers = new Callers({ db: c.db })
  const r = b.what === 'add' ? await callers.add(c.who, b.caller)
    : b.what === 'accept' ? await callers.accept(c.who, b.id) : b.what === 'pause' ? await callers.pause(c.who, b.id, false) : b.what === 'resume' ? await callers.pause(c.who, b.id, true)
      : b.what === 'end' ? await callers.end(c.who, b.id) : b.what === 'new-key' ? await callers.newKey(c.who, b.id) : await callers.press(c.who, b.id, b.what === 'start')
  return r.ok ? r : refused(r.why, r.why === 'not-allowed' ? 403 : r.why === 'not-found' ? 404 : 409)
}, body)
