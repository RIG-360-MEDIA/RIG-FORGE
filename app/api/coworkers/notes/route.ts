import { z } from 'zod'

import { Notes } from '@/lib/coworkers/notes'
import { MAX_NOTE, MAX_TOPIC } from '@/lib/coworkers/sizes'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => {
  const notes = new Notes({ db: c.db })
  return { notes: await notes.list(c.who), memoryOn: await notes.memoryOn(c.who), isAdmin: await notes.isAdmin(c.who) }
})

const write = z.object({ scope: z.enum(['me', 'project', 'firm']), projectId: z.string().max(60).nullable(), topic: z.string().min(1).max(MAX_TOPIC), text: z.string().min(1).max(MAX_NOTE) }).strict()
export const POST = route(async (c, body) => {
  const r = await new Notes({ db: c.db }).write(c.who, body)
  return r.ok ? { id: r.id } : refused(r.why)
}, write)
