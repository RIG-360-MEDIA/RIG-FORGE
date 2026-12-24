import { z } from 'zod'

import { unlearn } from '@/lib/coworkers/learned'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Takes back one thing that was remembered from this talk. */
export const POST = route(async (c, b, { id = '' }) => { const r = await unlearn(c.db, c.who, id, b.note); return r.ok ? {} : refused(r.why) }, z.object({ note: z.string().min(1).max(100) }).strict())
