import { z } from 'zod'

import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const shown = z.array(z.object({ id: z.string().max(200), hash: z.string().max(200) }).strict()).min(1).max(100)
export const POST = route(async (c, body) => {
  const { stepUpId, challenge } = await c.approvals.beginStepUp(c.who.orgId, c.who.userId, body.shown)
  return { stepUpId, options: await c.passkeys.ask(c.who, challenge) }
}, z.object({ shown }).strict())
