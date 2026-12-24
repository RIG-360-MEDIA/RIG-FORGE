import { Habits } from '@/lib/coworkers/memory-habit'
import { usedIn } from '@/lib/coworkers/memory-used'
import { Notes } from '@/lib/coworkers/notes'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Which remembered things this job was given, what it wrote down, and a question about a changed draft that belongs under it. */
export const GET = route(async (c, _body, { id = '' }) => {
  const used = await usedIn(c.db, c.who, id)
  if (!used) return refused('not-found', 404)
  return { ...used, habits: (await new Habits({ db: c.db, notes: new Notes({ db: c.db }) }).list(c.who)).filter((h) => h.jobId === id) }
})
