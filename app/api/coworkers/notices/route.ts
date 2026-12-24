import { z } from 'zod'

import { NOTICES, noticesOf, setNotices } from '@/lib/coworkers/notices'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({ notices: await c.db.tx((q) => noticesOf(q, c.who.orgId, c.who.userId)) }))

export const POST = route(async (c, b) => { await setNotices(c.db, c.who, b.notices); return {} }, z.object({ notices: z.enum(NOTICES) }).strict())
