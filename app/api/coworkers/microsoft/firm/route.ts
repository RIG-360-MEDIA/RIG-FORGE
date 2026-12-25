import { z } from 'zod'

import { microsoftOf } from '@/lib/coworkers/microsoft-web'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** An admin turns Microsoft on or off for the whole firm. */
export const POST = route(async (c, b) => {
  const r = await microsoftOf(c).setFirm(c.who, b.on)
  return r.ok ? { ok: true } : refused(r.why)
}, z.object({ on: z.boolean() }).strict())
