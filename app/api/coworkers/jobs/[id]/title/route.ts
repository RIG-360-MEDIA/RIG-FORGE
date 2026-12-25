import { z } from 'zod'

import { rename } from '@/lib/coworkers/title'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const POST = route(async (c, body, { id = '' }) => ((await rename(c.db, c.who, id, body.title)) ? { ok: true } : refused('no-such-job')), z.object({ title: z.string().min(1).max(200) }).strict())
