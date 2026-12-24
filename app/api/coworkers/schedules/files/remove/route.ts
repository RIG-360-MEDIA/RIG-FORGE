import { z } from 'zod'

import { dropScheduleFile } from '@/lib/coworkers/schedule-files'
import { refused, route } from '@/lib/coworkers/web'

/** `id`: the repeating job. Runs that are over keep what they had. */
export const POST = route(async (c, body) => ((await c.db.tx((q) => dropScheduleFile(q, c.who, body.id, body.file))) ? { ok: true } : refused('not-found', 404)), z.object({ id: z.string().max(60), file: z.string().max(60) }).strict())
