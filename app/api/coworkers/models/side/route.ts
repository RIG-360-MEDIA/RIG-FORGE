import { z } from 'zod'

import { SideSettings, SIDES } from '@/lib/coworkers/side-models'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Which model reads pictures, hears speech, searches by meaning and looks for tricks. For an admin. */
export const GET = route(async (c) => { const sides = await new SideSettings({ db: c.db }).list(c.who); return sides ? { sides } : refused('not-allowed', 403) })
export const POST = route(async (c, b) => {
  const r = await new SideSettings({ db: c.db }).set(c.who, b.side, b.modelId)
  return r.ok ? r : refused(r.why, r.why === 'not-allowed' ? 403 : 409)
}, z.object({ side: z.enum(SIDES), modelId: z.string().min(1).max(100).nullable() }).strict())
