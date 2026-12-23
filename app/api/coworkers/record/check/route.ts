import { chainOf } from '@/lib/coworkers/record-view'
import { isAdmin } from '@/lib/coworkers/staff'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Works out every link of the firm's record again. */
export const GET = route(async (c) => {
  if (!(await c.db.tx((q) => isAdmin(q, c.who)))) return refused('not-allowed', 403)
  const r = await chainOf(c.db, c.who.orgId)
  return r.ok ? { ok: true, rows: r.rows } : { ok: false, at: r.brokenAt }
})
