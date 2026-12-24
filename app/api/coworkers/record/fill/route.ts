import { fillView } from '@/lib/coworkers/fill-view'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => (await fillView(c.db, c.who)) ?? refused('not-allowed', 403))
