import { z } from 'zod'

import { Notes } from '@/lib/coworkers/notes'
import { noteRefused } from '@/lib/coworkers/note-refused'
import { refused, route } from '@/lib/coworkers/web'

/** `seen` and `before`: exactly what stood on the screen, the new words and the old ones beside them. */
export const POST = route(async (c, body) => {
  const r = await new Notes({ db: c.db }).answer(c.who, body.id, body.yes, body.seen, body.before)
  return r.ok ? { ok: true } : r.why === 'not-found' ? refused('content-changed') : noteRefused(r)
}, z.strictObject({ id: z.string().max(60), yes: z.boolean(), seen: z.string().max(4000), before: z.string().max(4000).nullable().optional() }))
