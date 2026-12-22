import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({ canConnect: c.canConnect, computers: await c.link.computers(c.who) }))
