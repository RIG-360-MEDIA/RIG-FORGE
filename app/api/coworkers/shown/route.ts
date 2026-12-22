import { Shown } from '@/lib/coworkers/shown'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c) => ({ shown: await new Shown({ db: c.db }).list(c.who) }))
