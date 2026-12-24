import { z } from 'zod'

import { Habits } from '@/lib/coworkers/memory-habit'
import { firmDrafts, myDrafts } from '@/lib/coworkers/memory-trust'
import { Notes } from '@/lib/coworkers/notes'
import { noteRefused } from '@/lib/coworkers/note-refused'
import { route, type Coworkers } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'
const habits = (c: Coworkers): Habits => new Habits({ db: c.db, notes: new Notes({ db: c.db }) })

/** Changes the person makes to drafts again and again, and how often a draft goes out as it was written. `firm` is null for all but admins. */
export const GET = route(async (c) => ({ habits: await habits(c).list(c.who), mine: await myDrafts(c.db, c.who), firm: await firmDrafts(c.db, c.who) }))
export const POST = route(async (c, b) => { const r = await habits(c).answer(c.who, b.id, b.how); return r.ok ? { ok: true } : noteRefused(r) }, z.strictObject({ id: z.string().max(60), how: z.enum(['yes', 'no', 'project']) }))
