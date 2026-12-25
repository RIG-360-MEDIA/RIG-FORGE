import { z } from 'zod'

import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Takes one of the person's own devices off. Never the last one: for that an admin helps. */
export const POST = route(async (c, b) => {
  const r = await c.passkeys.remove(c.who, b.id, { setupId: b.setupId, assertion: b.assertion })
  return r.ok ? { id: r.id } : refused(r.why)
}, z.object({ id: z.string().max(2000), setupId: z.string().max(200), assertion: z.unknown() }).strict())
