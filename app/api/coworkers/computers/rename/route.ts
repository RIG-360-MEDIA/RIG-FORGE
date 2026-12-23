import { z } from 'zod'

import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Answers with the name as it is kept: another computer of theirs may have the wanted one already. */
export const POST = route(async (c, b) => { const name = await c.link.rename(c.who, b.id, b.name); return name === null ? refused('not-found', 404) : { name } }, z.strictObject({ id: z.string().max(100), name: z.string().min(1).max(60) }))
