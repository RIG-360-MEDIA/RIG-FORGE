import { z } from 'zod'

import { Notes } from '@/lib/coworkers/notes'
import { noteRefused } from '@/lib/coworkers/note-refused'
import { refused, route } from '@/lib/coworkers/web'

const id = z.string().max(60)
const body = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('always'), id, on: z.boolean() }),
  z.strictObject({ do: z.enum(['wrong', 'right', 'back']), id }),
  z.strictObject({ do: z.literal('end'), id, day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
])

/** One press on one note: given to every job, wrong, right after all, over, true again. */
export const POST = route(async (c, b) => {
  const notes = new Notes({ db: c.db })
  if (b.do === 'always') { const r = await notes.setAlways(c.who, b.id, b.on); return r.ok ? { ok: true } : r.why === 'not-found' ? refused('not-allowed', 404) : noteRefused(r) }
  const ok = b.do === 'end' ? await notes.end(c.who, b.id, b.day) : b.do === 'back' ? await notes.back(c.who, b.id) : b.do === 'wrong' ? await notes.markWrong(c.who, b.id) : await notes.markRight(c.who, b.id)
  return ok ? { ok: true } : refused(b.do === 'back' ? 'name-is-taken' : 'not-allowed', b.do === 'back' ? 409 : 404)
}, body)
