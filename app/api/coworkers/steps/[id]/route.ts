import { stepResult } from '@/lib/coworkers/step-result'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c, _body, { id = '' }) => (await stepResult(c.db, c.who, id)) ?? refused('not-found', 404))
