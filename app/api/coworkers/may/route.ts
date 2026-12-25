import { isAdmin } from '@/lib/coworkers/staff'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Which parts of the page for looking after coworkers this person has. Each part asks again on its own. */
export const GET = route(async (c) => ({ isAdmin: await c.db.tx((q) => isAdmin(q, c.who)), isRig: c.rig }))
