import { z } from 'zod'

import { route } from '@/lib/coworkers/web'
import { turnWeek, weekView } from '@/lib/coworkers/week-round'

export const dynamic = 'force-dynamic'

/** What Forge found open when it looked round this week, and whether it looks round at all. */
export const GET = route(async (c) => c.db.tx((q) => weekView(q, c.who)))

export const POST = route(async (c, b) => { await c.db.tx((q) => turnWeek(q, c.who, b.on)); return { ok: true } }, z.object({ on: z.boolean() }).strict())
