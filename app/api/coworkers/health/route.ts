import { healthOf } from '@/lib/coworkers/health'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** What keeps failing in the firm, for its admins. No words of anybody's work. */
export const GET = route(async (c) => { const rows = await c.db.tx((q) => healthOf(q, c.who, new Date())); return rows ? { troubles: rows } : refused('not-allowed', 403) })
