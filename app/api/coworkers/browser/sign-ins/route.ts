import { signInsOf } from '@/lib/coworkers/browser-web'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The person's own kept sign-ins: the site and the dates, never what is in them. */
export const GET = route(async (c) => { const s = signInsOf(c); return { possible: s.possible, signIns: await s.list({ orgId: c.who.orgId, userId: c.who.userId }) } })
