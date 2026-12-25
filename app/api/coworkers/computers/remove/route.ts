import { z } from 'zod'

import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const POST = route(async (c, b) => ((await c.link.remove(c.who, b.id)) ? { id: b.id } : refused('not-found', 404)), z.strictObject({ id: z.string().max(100) }))
