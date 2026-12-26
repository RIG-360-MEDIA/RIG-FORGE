import { z } from 'zod'

import { dropFromFolder } from '@/lib/coworkers/folder'
import { refused, route } from '@/lib/coworkers/web'

/** For good. Jobs that took a copy keep theirs. */
export const POST = route(async (c, body) => ((await c.db.tx((q) => dropFromFolder(q, c.who, body.id, new Date()))) ? { ok: true } : refused('not-found', 404)), z.object({ id: z.string().max(60) }).strict())
