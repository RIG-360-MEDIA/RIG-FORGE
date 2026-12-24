import { z } from 'zod'

import { unlearn } from '@/lib/coworkers/learned'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Takes back one thing that was remembered from this talk. */
export const POST = route(async (c, b, { id = '' }) => ((await unlearn(c.db, c.who, id, b.note)) ? {} : refused('already-gone')), z.object({ note: z.string().min(1).max(100) }).strict())
