import { z } from 'zod'

import { NOTE_MODES, notesOf, setNotes } from '@/lib/coworkers/mail-notes'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route((c) => c.db.tx((q) => notesOf(q, c.who)))

export const POST = route(async (c, body) => { await c.db.tx((q) => setNotes(q, c.who, body.mode, new Date())); return { ok: true } }, z.object({ mode: z.enum(NOTE_MODES) }).strict())
