import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c, _body, { id = '' }) => (await c.desk.job(c.who, id)) ?? refused('not-found', 404))
