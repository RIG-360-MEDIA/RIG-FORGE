import { z } from 'zod'

import { Reminders } from '@/lib/coworkers/memory-when'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'
const id = z.string().max(60)

/** "When this comes up, say that." Such a line only adds words to a job and allows nothing. */
export const GET = route(async (c) => ({ reminders: await new Reminders({ db: c.db }).list(c.who) }))
export const POST = route(async (c, b) => {
  const all = new Reminders({ db: c.db })
  if (b.do === 'add') { const r = await all.write(c.who, { phrases: b.phrases, say: b.say, until: b.until, times: b.times }); return r.ok ? { id: r.id } : refused(r.why) }
  const ok = b.do === 'answer' ? await all.answer(c.who, b.id, b.yes, b.seen) : b.do === 'pause' ? await all.pause(c.who, b.id, b.paused) : await all.remove(c.who, b.id)
  return ok ? { ok: true } : refused(b.do === 'answer' ? 'content-changed' : 'not-allowed', b.do === 'answer' ? 409 : 404)
}, z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('add'), phrases: z.array(z.string().min(1).max(200)).min(1).max(5), say: z.string().min(1).max(1000), until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), times: z.number().int().min(1).max(100).nullable() }),
  z.strictObject({ do: z.literal('answer'), id, yes: z.boolean(), seen: z.string().max(2000) }), z.strictObject({ do: z.literal('pause'), id, paused: z.boolean() }), z.strictObject({ do: z.literal('remove'), id }),
]))
