import { z } from 'zod'

import { Notes } from '@/lib/coworkers/notes'
import { route } from '@/lib/coworkers/web'

/** Remembering at all, and learning by itself from talks and changed drafts. */
export const POST = route(async (c, body) => {
  const notes = new Notes({ db: c.db })
  if ('on' in body) await notes.setMemory(c.who, body.on)
  else await notes.setLearning(c.who, body.learning)
  return { ok: true }
}, z.union([z.strictObject({ on: z.boolean() }), z.strictObject({ learning: z.boolean() })]))
