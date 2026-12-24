import { z } from 'zod'

import { askTidy, tidied } from '@/lib/coworkers/dictation'
import { MOST_SPOKEN } from '@/lib/coworkers/dictation-check'
import { speechOn } from '@/lib/coworkers/side-models'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Dictated words in a cleaner form. First `text`, then the page asks with `id` until it is there. Only for the person who spoke. */
export const POST = route(async (c, body) => {
  if ('id' in body) return tidied(c.db, c.who, body.id)
  if (!c.speech || !(await c.db.tx((q) => speechOn(q, c.who.orgId)))) return refused('no-voice', 404)
  const id = await askTidy(c.db, c.who, body.text)
  return id ? { id } : refused('empty')
}, z.union([z.strictObject({ text: z.string().min(1).max(MOST_SPOKEN) }), z.strictObject({ id: z.string().max(60) })]))
