import { z } from 'zod'

import { awaited, restsBecause, stopWaiting } from '@/lib/coworkers/reply-watch'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({ answers: await c.db.tx((q) => awaited(q, c.who, new Date())), why: await c.db.tx((q) => restsBecause(q, c.who)) }))

export const POST = route(async (c, body) => ((await c.db.tx((q) => stopWaiting(q, c.who, body.stop))) ? { ok: true } : refused('not-allowed', 404)), z.object({ stop: z.string().max(60) }).strict())
