import { stopJob } from '@/lib/coworkers/runner'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const POST = route(async (c, _body, { id = '' }) => ((await stopJob(c.db, c.who.orgId, c.who.userId, id)) ? { stopped: true } : refused('not-running')))
