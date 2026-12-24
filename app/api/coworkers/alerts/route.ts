import { z } from 'zod'

import { Alerts } from '@/lib/coworkers/alerts'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** What is wrong now, what was, and who is told. Admins only. */
export const GET = route(async (c) => (await new Alerts({ db: c.db }).show(c.who)) ?? refused('not-allowed', 403))
export const POST = route(async (c, b) => { const r = await new Alerts({ db: c.db }).name(c.who, b.userId); return r.ok ? {} : refused(r.why, r.why === 'not-allowed' ? 403 : 404) }, z.object({ userId: z.string().min(1).max(100) }).strict())
