import { z } from 'zod'

import { MemoryWeek } from '@/lib/coworkers/memory-week'
import { Notes } from '@/lib/coworkers/notes'
import { noteRefused } from '@/lib/coworkers/note-refused'
import { MAX_NOTE, MAX_TOPIC } from '@/lib/coworkers/sizes'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => {
  const notes = new Notes({ db: c.db })
  const [list, ended, week, memoryOn, learning, isAdmin] = [await notes.list(c.who), await notes.ended(c.who), await new MemoryWeek({ db: c.db, notes }).card(c.who), await notes.memoryOn(c.who), await notes.learning(c.who), await notes.isAdmin(c.who)]
  return { notes: list, ended, week, memoryOn, learning, isAdmin }
})

/** `replaces`: the note it takes the place of. `changed`: the old one was true and stays with its days. */
const write = z.strictObject({
  scope: z.enum(['me', 'project', 'firm']), projectId: z.string().max(60).nullable(), topic: z.string().min(1).max(MAX_TOPIC), text: z.string().min(1).max(MAX_NOTE),
  replaces: z.string().max(60).optional(), changed: z.boolean().optional(), always: z.boolean().optional(), onlyFor: z.string().max(100).optional(),
})
export const POST = route(async (c, body) => {
  const r = await new Notes({ db: c.db }).write(c.who, body)
  return r.ok ? { id: r.id } : noteRefused(r)
}, write)
