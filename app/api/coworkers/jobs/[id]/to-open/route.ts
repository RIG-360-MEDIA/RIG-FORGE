import { z } from 'zod'

import { sayOpened, toOpen } from '@/lib/coworkers/to-open'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Addresses a connected tool wants the person to open. The page shows them in full and never opens one by itself. */
export const GET = route(async (c, _body, params) => ({ places: await toOpen(c.db, c.who, params.id ?? '') }))
export const POST = route(async (c, b) => ((await sayOpened(c.db, c.who, b)) ? { ok: true } : refused('not-found', 404)), z.object({ actionId: z.string().max(60), key: z.string().max(100), opened: z.boolean() }).strict())
