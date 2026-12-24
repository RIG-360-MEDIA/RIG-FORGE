import { workersOf } from '@/lib/coworkers/board-view'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Who works on it now: the one that leads, its helpers, and the last thing each did. From the record, not from a model. */
export const GET = route(async (c, _body, { id = '' }) => { const workers = await c.db.tx((q) => workersOf(q, c.who, id)); return workers.length > 0 ? { workers } : refused('not-found', 404) })
