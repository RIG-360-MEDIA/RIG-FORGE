import { scheduleFileBytes } from '@/lib/coworkers/schedule-files'
import { refused, route, saved } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c, _body, { id = '' }) => { const f = await c.db.tx((q) => scheduleFileBytes(q, c.who, id)); return f ? saved(f.name, f.bytes) : refused('not-found', 404) })
