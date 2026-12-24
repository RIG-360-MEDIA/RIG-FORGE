import { healthOf } from '@/lib/coworkers/health'
import { watchWorker } from '@/lib/coworkers/overseer'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** `worker`: whether anything can run just now. `troubles`: what often fails, only for an admin, else null. */
export const GET = route(async (c) => { const now = new Date(); return { worker: await watchWorker(c.db, now), troubles: await c.db.tx((q) => healthOf(q, c.who, now)) } })
